"""A lost database, brought back by the node itself.

The role guard calls this before the publisher starts, when `now.json` names a pass that this
node's ledger never numbered: the database is new, or it is an older copy. Two sources rebuild it:

1. **The newest backup that can be read** (`worker.backup`), for an empty ledger. It has every row
   as it was that night, the ones that were never published included.
2. **The journal** (`worker.ledger.journal`), from `now.json` back to that backup's last pass. It
   has every row published since, exactly as it was.

All of it is one transaction. If a backup does not fit the journal, the transaction is undone and
the next older backup is tried, and at last the journal alone, which goes back to the first pass.
If nothing fits, nothing is changed and the guard refuses, as it did before this existed.

Afterwards the ledger stands where the public files stand, so the publisher goes on from the next
number. What was listed or loaded since the backup and not yet published is listed again, and the
workers do it over; the same file gives the same keys.

Nothing here runs on a node that prod.lock does not name primary: the guard checks that first.
"""

import logging
import sys
import time
from collections.abc import Callable, Mapping
from pathlib import Path

from worker import backup
from worker.backup import Backups
from worker.ledger import journal, publish
from worker.ledger.fence import Connection
from worker.manifest import read_now
from worker.store import ObjectStore

__all__ = ["BACKUPS_TRIED", "Failed", "recover", "run"]

log = logging.getLogger(__name__)

BACKUPS_TRIED = 7
"""How many backups are tried before the journal alone: a week of them. A design value."""


SAY_EVERY = 60.0
"""Seconds between two signs of life. The deployer gives up on a guard that says nothing for minutes
(SILENCE in deploy/deployer/deploy.py), and waits for one that still reads."""


class Failed(Exception):
    """Nothing could rebuild the ledger. It is as it was."""


def _empty(conn: Connection) -> bool:
    row = conn.execute(
        "select not exists (select from ingest.interval)"
        " and not exists (select from ingest.publish_pass)"
    ).fetchone()
    return row is not None and bool(row[0])


def _heard(get: Callable[[str], bytes | None]) -> Callable[[str], bytes | None]:
    """`get`, which says now and then how many journal entries it has read."""
    read, said = 0, time.monotonic()

    def heard(key: str) -> bytes | None:
        nonlocal read, said
        data = get(key)
        read += 1
        if time.monotonic() - said >= SAY_EVERY:
            print(f"recovery: {read} journal entries read", file=sys.stderr, flush=True)
            said = time.monotonic()
        return data

    return heard


def _attempt(conn: Connection, store: ObjectStore, data: bytes | None) -> str | None:
    """One try, in one transaction. None if the ledger is not behind any more."""
    with conn.transaction():
        conn.execute("set transaction isolation level read committed")
        conn.execute("select pg_advisory_xact_lock(%s::bigint)", (publish.SERIAL,))
        # Nothing else may write: a poller that started on an empty ledger would leave rows that
        # the backup has too.
        conn.execute(
            "lock table ingest.interval, ingest.known_gap, ingest.publish_pass"
            " in share row exclusive mode"
        )
        pointer = store.read_pointer()
        if pointer is None:
            raise Failed("now.json is absent in the store")
        visible = read_now(pointer.data)
        if not journal.behind(conn, visible.seq):
            return None
        source = "this node's older ledger"
        if data is not None:
            header = backup.load(conn, data)
            source = f"the backup of {header.taken_at} (pass {header.last_seq})"
        elif _empty(conn):
            source = "no backup"
        if journal.lacks(conn, visible.seq):
            added = journal.replay(conn, _heard(store.get), visible)
        else:
            journal.agree(conn, visible)
            added = journal.Replayed(0, 0)
        listed = journal.relist(conn)
        return (
            f"rebuilt up to pass {visible.seq} from {source} and {added.passes} journal entries:"
            f" {added.intervals} published files, {listed} files to look for again"
        )


def recover(
    conn: Connection, store: ObjectStore, backups: Backups | None, key: Path | None
) -> str | None:
    """Rebuild a ledger that is behind the public pointer. Returns what was done, or None if there
    was nothing to do. Raises Failed, with the ledger unchanged."""
    if not publish.lock(conn):
        raise Failed("another publisher holds the lock")
    try:
        names: list[str | None] = [None]
        if backups is not None and _empty(conn):
            try:
                names = [*backups.names()[:BACKUPS_TRIED], None]
            except Exception as error:
                log.warning("the backups cannot be listed: %s", type(error).__name__)
        why = ""
        for name in names:
            try:
                data = None
                if name is not None:
                    assert backups is not None and key is not None
                    data = backup.unseal(backups.get(name), key)
                return _attempt(conn, store, data)
            except (Failed, journal.Broken) as error:
                why = str(error)
            except Exception as error:
                if conn.broken:
                    raise
                why = str(error) if isinstance(error, backup.Unusable) else type(error).__name__
            log.warning("recovery from %s failed: %s", name or "the journal alone", why)
        raise Failed(why)
    finally:
        if not conn.broken:
            publish.unlock(conn)


def run(environ: Mapping[str, str]) -> str | None:
    """`recover` with the publisher's own settings and credentials."""
    from worker.__main__ import configured_store
    from worker.db import connect

    store = configured_store("publish")
    found = backup.configured(environ)
    backups, key = found if found is not None else (None, None)
    with connect(environ["GL_DATABASE_URL"]) as conn:
        return recover(conn, store, backups, key)
