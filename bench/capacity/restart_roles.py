"""The roles of restart.py, inside the worker image, on a virtual clock."""

import importlib
import json
import os
import shutil
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from replay import finish, poll_batch
from worker import dataplane
from worker.db import connect
from worker.ledger import publish, tier1
from worker.ledger.fence import Connection

STATE = Path("/state")
MINUTE = timedelta(minutes=1)


def seed(conn: Connection, day: list[dict[str, Any]]) -> None:
    """The day as a publisher that never stopped would have left it: one pass for each stamp,
    each hour sealed by the first pass after its cut."""
    stamps = sorted({row["stamp"] for row in day})
    number = {stamp: n for n, stamp in enumerate(stamps, start=1)}
    for stamp, seq in number.items():
        at = datetime.fromisoformat(stamp) + 8 * MINUTE
        sealed = dataplane.floor_hour(dataplane.cut_of(at)) - timedelta(hours=1)
        conn.execute(
            "insert into ingest.publish_pass (seq, started_at, finished_at, manifest_key, objects)"
            " values (%s, %s, %s, 'seeded', %s)",
            (seq, at, at, json.dumps({"layout": 2, "compaction_hour": sealed.isoformat()})),
        )
    last = datetime.fromisoformat(stamps[-1])
    conn.execute(  # the pass that sealed the last hour of the day
        "insert into ingest.publish_pass (seq, started_at, finished_at, manifest_key, objects)"
        " values (%s, %s, %s, 'seeded', %s)",
        (len(stamps) + 1, last + 30 * MINUTE, last + 30 * MINUTE,
         json.dumps({"layout": 2, "compaction_hour": dataplane.floor_hour(last).isoformat()})),
    )  # fmt: skip
    for row in day:
        stamp = datetime.fromisoformat(row["stamp"])
        for key in (row["facts"], row["display"]):
            target = Path("/data/store") / key
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(Path("/lake") / key, target)
        conn.execute(
            "insert into ingest.interval (stream, stamp, url, size, md5, state, listed_at,"
            " loaded_at, published_at, seq, parquet_key, rows)"
            " values (%s, %s, 'https://seeded.invalid/', 1, 'x', 'published',"
            " %s, %s, %s, %s, %s, %s)",
            (row["stream"], stamp, stamp, stamp + 5 * MINUTE, stamp + 8 * MINUTE,
             number[row["stamp"]], row["facts"], row["rows"]),
        )  # fmt: skip


def main(role: str) -> None:
    fixture = json.loads((STATE / "fixture.json").read_bytes())
    hour = datetime.fromisoformat(fixture["hour"])
    day = len(fixture["day"])
    total = day + len(fixture["files"])
    with connect(os.environ["GL_DATABASE_URL"]) as conn:
        if role == "seed":
            seed(conn, fixture["day"])
            return
        now = hour + 55 * MINUTE  # the live hour is listed and not yet sealed
        if role == "poll":
            poll_batch(conn, fixture["files"], hour, now)
            while True:
                time.sleep(1)
        store = importlib.import_module("worker.__main__").configured_store(role)

        def fetch(url: str) -> bytes:
            return (Path("/fixtures") / Path(urlparse(url).path).name).read_bytes()

        if role == "work":
            while True:
                if finish(tier1.walk(conn, store, fetch, clock=lambda: now)) is tier1.Outcome.IDLE:
                    time.sleep(0.2)
        if not publish.lock(conn):
            raise RuntimeError("a second publisher holds this benchmark's lock")
        plane = dataplane.DataPlane(dataplane.lake_reader(store.get))
        began = time.monotonic()
        first = 0.0
        sealed = False
        while True:
            result = finish(publish.run_pass(conn, store, plane, clock=lambda at=now: at))
            if result.outcome is publish.Outcome.FENCED:
                raise RuntimeError("the publisher was fenced")
            first = first or round(time.monotonic() - began, 1)
            row = conn.execute(
                "select count(*) from ingest.interval where state = 'published'"
            ).fetchone()
            assert row is not None
            if sealed and row[0] == total and not (STATE / "done").exists():
                cold = dataplane.cold_start(store.get)
                assert cold.hourly is not None
                done = {
                    "published": row[0],
                    "reachable": len(cold.intervals),
                    "hours": len(cold.hourly.hours),
                    "first_pass_seconds": first,
                }
                (STATE / "done.tmp").write_text(json.dumps(done))
                (STATE / "done.tmp").replace(STATE / "done")
            if row[0] == total and not sealed:
                now, sealed = hour + 76 * MINUTE, True
                continue
            time.sleep(0.2)


if __name__ == "__main__":
    main(sys.argv[1])
