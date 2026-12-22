"""Rebuild the files that the publisher set aside (docs/adr/0040-damaged-files-are-set-aside.md).

The publisher reads the lake files of every interval it shows. When one is missing or damaged it
marks the row and goes on without it (`publish.set_aside`). The row keeps its state: `loaded`
waits to be published, `published` stays published. Here a worker takes the marked row under a
lease, builds the lake files again from the stored zip, or from GDELT's if that is gone too,
checks that they can be read, and clears the mark. The publisher's next pass shows it again.

Both writes at the end of a repair name the token of its lease, as tier 1's do. The two kinds of
lease never meet: tier 1 leases rows that are not `loaded` yet, a repair only rows set aside.
"""

import logging
from collections.abc import Callable, Generator
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import LiteralString
from uuid import UUID

from gdelt import Stream, parse_gkg

from worker import lake
from worker.feed import FetchError
from worker.ledger import keys, tier1
from worker.ledger.fence import Connection
from worker.store import ObjectStore

__all__ = [
    "Mended",
    "Repair",
    "Step",
    "delay",
    "lease",
    "mend",
    "put_off",
    "restore",
    "run_one",
]

log = logging.getLogger(__name__)

_NOW: LiteralString = "coalesce(%(now)s::timestamptz, now())"
_LEASE: LiteralString = f"""
update ingest.interval
   set lease_token = gen_random_uuid(),
       lease_until = {_NOW} + interval '5 minutes',
       repair_tries = repair_tries + 1
 where (stream, stamp) = (
         select stream, stamp
           from ingest.interval
          where aside_at is not null
            and next_attempt_at <= {_NOW}
            and (lease_until is null or lease_until < {_NOW})
          order by stamp desc, stream
          for update skip locked
          limit 1)
returning stream, stamp, lease_token, url, size, md5, raw_key, parquet_key, repair_tries
"""

# The end of both writes a repair makes. The second line is the fence.
REPAIR_WHERE: LiteralString = """
 where (stream, stamp) = (%(stream)s::ingest.stream, %(stamp)s)
   and lease_token = %(token)s
   and aside_at is not null
"""

_RESTORE: LiteralString = f"""
update ingest.interval
   set parquet_key = %(parquet_key)s, rows = %(rows)s,
       aside_at = null, aside_reason = null, repaired_at = {_NOW},
       lease_token = null, lease_until = null
"""

_PUT_OFF: LiteralString = f"""
update ingest.interval
   set aside_reason = %(reason)s, next_attempt_at = {_NOW} + %(delay)s,
       lease_token = null, lease_until = null
"""


@dataclass(frozen=True, slots=True)
class Repair:
    """One worker's right to rebuild one file, and the row as it was when it took it."""

    stream: Stream
    stamp: datetime
    token: UUID
    url: str
    size: int | None
    md5: str | None
    raw_key: str | None
    parquet_key: str
    tries: int  # repairs started on this file since it was set aside, this one included


class Mended(StrEnum):
    """How a repair ended."""

    IDLE = "idle"  # nothing to repair
    RESTORED = "restored"
    PUT_OFF = "put off"
    FENCED = "fenced"  # the write changed no row: the lease was no longer this repair's


class Step(StrEnum):
    """Where a repair can be between two steps."""

    LEASED = "leased"
    STORED = "stored"  # one of the two lake files is PUT
    COMMIT = "commit"


def lease(conn: Connection, *, now: datetime | None = None) -> Repair | None:
    """Take the newest file that waits for a repair, for 5 minutes. None if there is none."""
    row = conn.execute(_LEASE, {"now": now}).fetchone()
    return None if row is None else Repair(Stream(row[0]), *row[1:])


def _write(
    conn: Connection, held: Repair, changes: LiteralString, values: dict[str, object]
) -> bool:
    target = {"stream": held.stream.value, "stamp": held.stamp, "token": held.token}
    return conn.execute(changes + REPAIR_WHERE, target | values).rowcount == 1


def restore(
    conn: Connection, held: Repair, parquet_key: str, rows: int, *, now: datetime | None = None
) -> bool:
    """The file can be read again, under `parquet_key`. It is no longer aside."""
    return _write(conn, held, _RESTORE, {"parquet_key": parquet_key, "rows": rows, "now": now})


def put_off(conn: Connection, held: Repair, reason: str, *, now: datetime | None = None) -> bool:
    """This repair did not work. Try again after a wait."""
    return _write(conn, held, _PUT_OFF, {"reason": reason, "delay": delay(held.tries), "now": now})


def delay(tries: int) -> timedelta:
    """The wait after a file's `tries`-th failed repair: 30 s, doubling, capped at 6 hours. It
    never gives up, so a release that fixes the cause also fixes the file."""
    return min(timedelta(hours=6), timedelta(seconds=30) * 2 ** min(tries - 1, 16))


def _fault(held: Repair, facts_key: str, facts: bytes | None, display: bytes | None) -> str | None:
    """What stops the publisher from reading these lake files, or None. The same reads as its."""
    from worker import shards  # only a repair needs it, and it is large

    if facts is None or display is None:
        return "a lake file is missing"
    if not keys.holds(facts_key, facts, display):
        return "the lake files are not the bytes that were written"
    try:
        shards.read_articles(held.stream, held.stamp, facts, display)
    except MemoryError:
        raise
    except Exception as error:
        return f"the lake files cannot be read: {type(error).__name__}"
    return None


_COPIES = 8
"""How many names one repair looks at. Each damaged name is one time that the store damaged this
file, so more than a few mean that it is the store."""


def _free_keys(
    store: ObjectStore, held: Repair, facts: bytes, display: bytes
) -> tuple[str, str] | None:
    """The first pair of keys where neither object would replace another: each is absent, or has
    these bytes already. It depends on the store alone, so a repair that starts again after a
    crash finds the same pair."""
    for copy in range(_COPIES):
        facts_key, display_key = keys.lake_keys(held.stream, held.stamp, facts, display, copy=copy)
        if store.get(facts_key) in (None, facts) and store.get(display_key) in (None, display):
            return facts_key, display_key
    return None


def mend(
    conn: Connection,
    store: ObjectStore,
    fetch: Callable[[str], bytes],
    *,
    clock: Callable[[], datetime | None] = lambda: None,
) -> Generator[Step, None, Mended]:
    """Rebuild the lake files of one file that is set aside. A generator for the property test,
    like tier 1's `walk`. The same zip gives the same bytes, so files that were lost come back under
    their old name. No object is replaced: files that were damaged come back under a new one.
    """
    held = lease(conn, now=clock())
    if held is None:
        return Mended.IDLE
    yield Step.LEASED

    def failed(reason: str) -> Generator[Step, None, Mended]:
        yield Step.COMMIT
        if not put_off(conn, held, reason, now=clock()):
            return Mended.FENCED
        log.warning("%s %s is still aside: %s", held.stream, held.stamp, reason)
        return Mended.PUT_OFF

    data = store.get(held.raw_key) if held.raw_key is not None else None
    if data is None or not tier1.as_listed(held, data):
        try:
            data = fetch(held.url)
        except FetchError as error:
            return (yield from failed(f"the stored zip is unusable; download failed: {error}"))
        if not tier1.as_listed(held, data):
            return (yield from failed("the stored zip and GDELT's differ from the listing"))
    try:
        parsed = parse_gkg(tier1.unzip(data))
    except tier1.Unreadable:
        return (yield from failed("the zip cannot be opened"))
    del data
    if tier1.too_broken(parsed.stats):
        return (yield from failed("too many lines of the zip fail the contract"))
    rows = len(parsed.rows)
    facts, display = lake.build(parsed.rows, parsed.stats)
    del parsed
    free = _free_keys(store, held, facts, display)
    if free is None:
        return (yield from failed("every name for the rebuilt files holds a damaged file"))
    facts_key, display_key = free
    store.put(display_key, display)
    yield Step.STORED
    store.put(facts_key, facts)
    # Read back what the publisher will read. Without this a store that loses writes, or files
    # that no release can read, would go aside and come back for ever.
    fault = _fault(held, facts_key, store.get(facts_key), store.get(display_key))
    if fault is not None:
        return (yield from failed(f"rebuilt, but {fault}"))
    yield Step.COMMIT
    if not restore(conn, held, facts_key, rows, now=clock()):
        return Mended.FENCED
    log.info("%s %s is repaired and no longer aside", held.stream, held.stamp)
    return Mended.RESTORED


def run_one(conn: Connection, store: ObjectStore, fetch: Callable[[str], bytes]) -> Mended:
    """Run one repair to its end."""
    steps = mend(conn, store, fetch)
    while True:
        try:
            next(steps)
        except StopIteration as done:
            outcome: Mended = done.value
            return outcome
