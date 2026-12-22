"""Run the poller, a tier-1 worker or the publisher from the command line.

    GL_DATABASE_URL=postgresql://worker@127.0.0.1:5432/globalens \\
    GL_STORE_DIR=/path/outside/the/repository \\
    python -m worker poll        # or: work, publish

All three run until interrupted. Any number of `work` processes may run at once: the ledger's
leases keep them apart. One `publish` process runs: a second one exits (`worker.publisher`).
Optional settings:

    GL_WRITE_LOG=/path/writes.jsonl     one line per object PUT, for the write-budget count
    GL_HEALTHCHECK_URL=https://...      the publisher's dead-man ping; none if unset

Use GL_R2_ACCOUNT_ID in place of GL_STORE_DIR to use R2. GL_R2_SECRETS_DIR defaults to
/run/secrets. The role reads its own mounted bucket credentials (ADR-0024).
"""

import argparse
import logging
import os
import signal
import sys
import threading
import time
from pathlib import Path
from types import FrameType

from worker.db import connect
from worker.store import FolderStore, LoggingStore, ObjectStore

log = logging.getLogger("worker")

IDLE_SECONDS = 2.0  # how long a worker waits when the ledger has nothing ready


def configured_store(role: str) -> ObjectStore:
    store_dir = os.environ.get("GL_STORE_DIR")
    account = os.environ.get("GL_R2_ACCOUNT_ID")
    if bool(store_dir) == bool(account):
        raise ValueError("set exactly one of GL_STORE_DIR and GL_R2_ACCOUNT_ID")
    store: ObjectStore
    if store_dir:
        store = FolderStore(Path(store_dir))
    else:
        from worker.r2 import role_store

        store = role_store(
            role, account or "", Path(os.environ.get("GL_R2_SECRETS_DIR", "/run/secrets"))
        )
    write_log = os.environ.get("GL_WRITE_LOG")
    return LoggingStore(store, Path(write_log)) if write_log else store


def _work(dsn: str, store: ObjectStore, stop: threading.Event) -> None:
    from worker import feed
    from worker.ledger import aside, tier1

    with connect(dsn) as conn:
        while not stop.is_set():
            try:
                # A damaged file first: it is rare, and it is news the site is missing.
                aside.run_one(conn, store, feed.http_get)
                outcome = tier1.run_one(conn, store, feed.http_get)
            except Exception:
                if conn.broken:
                    raise
                # The walk died mid-step. Its lease expires and the step is repeated.
                log.exception("a walk failed; its lease will expire")
                outcome = tier1.Outcome.IDLE
            if outcome is tier1.Outcome.FENCED:
                log.warning("a commit was rejected: the lease had passed to another worker")
            if outcome is tier1.Outcome.IDLE:
                stop.wait(IDLE_SECONDS)


def _poll(dsn: str, stop: threading.Event) -> None:
    from worker import poller

    with connect(dsn) as conn:
        poller.run(conn, stop)


def healthcheck_url() -> str | None:
    path = os.environ.get("GL_HEALTHCHECK_URL_FILE")
    value = os.environ.get("GL_HEALTHCHECK_URL")
    if not path:
        return value or None
    if value:
        raise ValueError("configure only one Healthchecks URL source")
    try:
        value = Path(path).read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        raise ValueError("unreadable Healthchecks URL file") from None
    if not value.startswith("https://") or any(char.isspace() for char in value):
        raise ValueError("invalid Healthchecks URL file")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m worker", description=__doc__)
    parser.add_argument("role", choices=["poll", "work", "publish"])
    arguments = parser.parse_args(argv)

    logging.Formatter.converter = time.gmtime  # log times in UTC, like every stamp
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)sZ %(levelname)s %(name)s [%(process)d] %(message)s",
    )
    dsn = os.environ.get("GL_DATABASE_URL")
    if not dsn:
        parser.error("GL_DATABASE_URL is not set")

    stop = threading.Event()

    def interrupted(signum: int, frame: FrameType | None) -> None:
        stop.set()

    signal.signal(signal.SIGINT, interrupted)
    signal.signal(signal.SIGTERM, interrupted)

    if arguments.role == "poll":
        _poll(dsn, stop)
        return 0
    try:
        store = configured_store(arguments.role)
    except ValueError as exc:
        parser.error(str(exc))
    if arguments.role == "work":
        _work(dsn, store, stop)
        return 0
    from worker import publisher

    try:
        ping = healthcheck_url()
    except ValueError as exc:
        parser.error(str(exc))
    with connect(dsn) as conn:
        catalogue = os.environ.get("GL_TRANSLATION_CATALOGUE")
        return publisher.serve(
            conn,
            store,
            stop,
            healthcheck_url=ping,
            translation_catalogue=Path(catalogue) if catalogue else None,
        )


if __name__ == "__main__":
    sys.exit(main())
