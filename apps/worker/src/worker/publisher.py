"""The publisher process: it takes the lock, then runs a pass every PASS_SECONDS until stopped.

    GL_DATABASE_URL=postgresql://worker@127.0.0.1:5432/globalens \\
    GL_STORE_DIR=/path/outside/the/repository \\
    python -m worker publish

A second publisher cannot take the lock and exits at once with EXIT_LOCKED. If a pass is
overtaken by a later one, another publisher is running without the lock: the process stops with
EXIT_FENCED rather than race it. A pass that fails is logged and tried again after PASS_SECONDS;
a broken database connection ends the process.

On every turn, whatever became of the pass, it reports to Healthchecks.io's dead-man switch at
GL_HEALTHCHECK_URL whether both streams are still arriving (`worker.freshness`). With no URL
configured it pings nothing. A ping URL is a secret: it is never logged.

The passes are the ledger's (`worker.ledger.publish`); this module only runs them.
"""

import logging
import threading
from datetime import UTC, datetime
from pathlib import Path

from worker import freshness
from worker.dataplane import DataPlane, lake_reader
from worker.ledger import publish
from worker.ledger.fence import Connection
from worker.ledger.publish import Outcome
from worker.store import ObjectStore
from worker.translation import CatalogueFile

__all__ = ["EXIT_FENCED", "EXIT_LOCKED", "PASS_SECONDS", "serve"]

log = logging.getLogger(__name__)

PASS_SECONDS = 30.0
"""How long the publisher waits after a pass that had nothing to do."""

EXIT_LOCKED = 3
"""The exit status of a publisher that found another holding the lock."""

EXIT_FENCED = 4
"""The exit status of a publisher whose pass was overtaken by another publisher's."""


def serve(
    conn: Connection,
    store: ObjectStore,
    stop: threading.Event,
    *,
    healthcheck_url: str | None = None,
    pass_seconds: float = PASS_SECONDS,
    translation_catalogue: Path | None = None,
    pinger: freshness.Pinger = freshness.ping,
) -> int:
    """Publish until `stop` is set. Returns the process's exit status."""
    if not publish.lock(conn):
        log.error("another publisher holds the lock; this one exits")
        return EXIT_LOCKED
    plane = DataPlane(lake_reader(store.get))
    catalogue = CatalogueFile(translation_catalogue) if translation_catalogue else None
    watch = freshness.Watch(healthcheck_url, pinger=pinger)
    while not stop.is_set():
        result = None
        try:
            if catalogue:
                plane.set_translations(catalogue.current(datetime.now(UTC).date()))
            result = publish.run(conn, store, plane)
        except Exception:
            if conn.broken:
                raise
            log.exception("a pass failed; trying again in %s seconds", pass_seconds)
        if result is not None and result.outcome is Outcome.FENCED:
            log.error("pass %s was overtaken: another publisher is running", result.seq)
            return EXIT_FENCED
        if result is not None and result.outcome is Outcome.PUBLISHED:
            writes = result.writes.json() if result.writes is not None else {}
            written = sum(kind["n"] for kind in writes.get("puts", {}).values())
            log.info(
                "pass %s published %d intervals and wrote %d objects",
                result.seq,
                len(result.published),
                written,
            )
        watch.check(conn)
        if result is None or result.outcome is Outcome.IDLE:
            stop.wait(pass_seconds)
    return 0
