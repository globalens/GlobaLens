"""Three long-lived, independent #16 roles with fixture HTTP and a virtual UTC clock."""

import importlib
import json
import os
import sys
import time
from collections.abc import Generator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

# Keep the production CLI's eager imports in every measured process.
from control import STATE
from control import stage as current_stage
from worker import dataplane, feed, poller, stamps
from worker.db import connect
from worker.ledger import publish, tier1
from worker.ledger.fence import Connection
from worker.store import FolderStore


def finish[T](generator: Generator[Any, None, T]) -> T:
    while True:
        try:
            next(generator)
        except StopIteration as done:
            return done.value


def poll_batch(
    conn: Connection, files: dict[str, dict[str, Any]], hour: datetime, now: datetime
) -> None:
    for minute in range(0, 60, 15):
        stamp = stamps.format_stamp(hour + timedelta(minutes=minute))
        listings: dict[str, bytes] = {}
        for stream, url in feed.LASTUPDATE_URL.items():
            address = stamps.file_url(stream, stamps.parse_stamp(stamp))
            file = files[address.rsplit("/", 1)[1]]
            listings[url] = f"{file['bytes']} {file['md5']} {address}\n".encode("ascii")
        poller.poll_once(conn, get=listings.__getitem__, now=now)


def main(role: str, restarted: bool) -> None:
    fixture = json.loads((STATE / "fixture.json").read_bytes())
    hour = datetime.fromisoformat(fixture["hour"])
    times = {1: hour, 2: hour + timedelta(minutes=55), 3: hour + timedelta(hours=1, minutes=16)}
    store = (
        importlib.import_module("worker.__main__").configured_store(role)
        if role != "poll" and os.environ.get("CAPACITY_TRANSFER_TLS") == "1"
        else FolderStore(Path("/data/store"))
    )
    plane = dataplane.DataPlane(dataplane.lake_reader(store.get)) if role == "publish" else None

    def fetch(url: str) -> bytes:
        name = Path(urlparse(url).path).name
        if name not in fixture["files"]:
            raise ValueError("file outside selected fixture hours")
        return (Path("/fixtures") / name).read_bytes()

    with connect(os.environ["GL_DATABASE_URL"]) as conn:
        if role == "publish" and not publish.lock(conn):
            raise RuntimeError("a second publisher holds this benchmark's database lock")
        if restarted:
            (STATE / f"restarted-{role}").touch()
        polled = 0
        while True:
            if role != "poll" and not restarted and (STATE / "restart-clients").is_file():
                return  # release DB connection and publisher lock before replacing this process
            stage = current_stage()
            if stage:
                now = times[stage]
                if role == "poll" and stage < 3 and stage != polled:
                    batch_hour = hour - timedelta(hours=2 - stage)
                    poll_batch(conn, fixture["files"], batch_hour, now)
                    polled = stage
                elif role == "work":
                    steps = tier1.walk(conn, store, fetch, clock=lambda fixed=now: fixed)
                    outcome = finish(steps)
                    if outcome not in (tier1.Outcome.IDLE, tier1.Outcome.LOADED):
                        raise RuntimeError(f"unexpected worker outcome {outcome}")
                    if outcome is tier1.Outcome.LOADED:
                        continue
                elif role == "publish":
                    assert plane is not None
                    result = finish(
                        publish.run_pass(conn, store, plane, clock=lambda fixed=now: fixed)
                    )
                    if result.outcome is publish.Outcome.FENCED:
                        raise RuntimeError("benchmark publisher fenced")
                    if result.outcome is publish.Outcome.PUBLISHED:
                        row = conn.execute(
                            "select count(*) from ingest.interval where state='published'"
                        ).fetchone()
                        assert row is not None
                        count = row[0]
                        if count == (8 if stage == 1 else 16):
                            (STATE / f"published-{stage}").touch()
            time.sleep(0.1)


if __name__ == "__main__":
    importlib.import_module("worker.__main__")  # include the production CLI’s eager imports
    try:
        main(sys.argv[1], "--restarted" in sys.argv)
        os.execv(sys.executable, [sys.executable, __file__, sys.argv[1], "--restarted"])
    except Exception:
        (STATE / "failed").touch()
        raise
