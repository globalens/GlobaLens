"""The journal: what each pass published, kept beside the public files, outside the database.

Just before a pass moves `now.json` it stores one small object: the ledger rows it is about to
publish and its own row in `ingest.publish_pass`. `now.json` names that object, and the object names
the one of the last pass that committed before it. So the public pointer leads to every row the
ledger has ever published, newest pass first.

Two things follow:

- **A pass that never moved the pointer is not in the chain**, whatever it stored.
- **A pass that moved the pointer and died before its commit** is in the chain while the pointer
  names it. The next pass publishes the same rows again and names the last pass that committed, so
  the chain goes around the dead one, as the ledger does.

`replay` is the way back. It takes a ledger that has nothing, or an older state of itself, and adds
the passes that it lacks, each with the number, the rows and the keys it had. It is one part of a
recovery; `worker.recovery` does the rest.

The object is public. It holds stamps, sizes, hashes, keys and times: no title and no link to an
article. The walkthrough is WALKTHROUGH.md, beside this file.
"""

import hashlib
import json
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, LiteralString, cast

from gdelt import Stream
from psycopg.types.json import Jsonb

from worker import stamps
from worker.dataplane import Interval, Plan, floor_hour
from worker.ledger import fence
from worker.ledger.fence import Connection, Listing
from worker.manifest import Now, dump, time_text

__all__ = [
    "Broken", "Replayed", "agree", "behind", "compaction_hour", "entry", "lacks", "relist",
    "replay",
]  # fmt: skip

VERSION = 1

Get = Callable[[str], bytes | None]

_COLUMNS = (
    "stream", "stamp", "url", "size", "md5", "rows", "raw_key", "parquet_key", "listed_at",
    "loaded_at",
)  # fmt: skip

_ROWS: LiteralString = """
select stream::text, stamp, url, size, md5, rows, raw_key, parquet_key, listed_at, loaded_at
  from ingest.interval
 where (stream, stamp) in (select * from unnest(%(streams)s::ingest.stream[],
                                                %(stamps)s::timestamptz[]))
 order by stamp, stream
"""

_STARTED: LiteralString = "select started_at from ingest.publish_pass where seq = %(seq)s"

_LAST: LiteralString = """
select seq, manifest_key, objects ->> 'journal' from ingest.publish_pass
 where finished_at is not null
 order by seq desc limit 1
"""

_MANIFEST: LiteralString = """
select manifest_key from ingest.publish_pass where seq = %(seq)s and finished_at is not null
"""

_RESERVED: LiteralString = "select coalesce(max(seq), 0) from ingest.publish_pass"

# A number that the older state had reserved and not finished is taken over; a finished one is not.
_PASS: LiteralString = """
insert into ingest.publish_pass (seq, manifest_key, started_at, finished_at, objects)
values (%(seq)s, %(manifest)s, %(started_at)s, %(written_at)s, %(objects)s)
on conflict (seq) do update
   set manifest_key = excluded.manifest_key, started_at = excluded.started_at,
       finished_at = excluded.finished_at, objects = excluded.objects
 where publish_pass.finished_at is null
"""

# The older state may know the file at any step before `published`, or not at all. A row that is
# published already belongs to an older pass, and then the chain is not this ledger's.
_INTERVAL: LiteralString = """
insert into ingest.interval as i
  (stream, stamp, url, size, md5, state, seq, rows, raw_key, parquet_key, listed_at, loaded_at,
   published_at)
values
  (%(stream)s::ingest.stream, %(stamp)s, %(url)s, %(size)s, %(md5)s, 'published', %(seq)s, %(rows)s,
   %(raw_key)s, %(parquet_key)s, %(listed_at)s, %(loaded_at)s, %(written_at)s)
on conflict (stream, stamp) do update
   set url = excluded.url, size = excluded.size, md5 = excluded.md5, state = 'published',
       seq = excluded.seq, rows = excluded.rows, raw_key = excluded.raw_key,
       parquet_key = excluded.parquet_key, listed_at = excluded.listed_at,
       loaded_at = excluded.loaded_at, published_at = excluded.published_at,
       lease_token = null, lease_until = null, last_error = null,
       aside_at = null, aside_reason = null
 where i.state <> 'published'
"""

# The poller looks forward from the newest stamp it knows. A stamp before that one which the ledger
# does not have would never be asked for again.
_HOLES: LiteralString = """
select s.stream::text, g.stamp
  from (select stream, min(stamp) as first, max(stamp) as last
          from ingest.interval group by stream) s
 cross join lateral generate_series(s.first, s.last, interval '15 minutes') as g(stamp)
 where not exists (select from ingest.interval i
                    where i.stream = s.stream and i.stamp = g.stamp)
   and not exists (select from ingest.known_gap k
                    where k.stream = s.stream and g.stamp between k.first_stamp and k.last_stamp)
 order by g.stamp, s.stream
"""


class Broken(Exception):
    """The chain cannot be followed, or it is not this ledger's."""


def compaction_hour(plan: Plan) -> datetime:
    """The hour that a pass's cut closed, as `ingest.publish_pass.objects` records it."""
    return floor_hour(plan.cut) - timedelta(hours=1)


def _last(conn: Connection) -> tuple[int, str, str | None] | None:
    row = conn.execute(_LAST).fetchone()
    return None if row is None else (row[0], row[1], row[2])


def entry(
    conn: Connection, seq: int, intervals: Sequence[Interval], plan: Plan, now: datetime
) -> tuple[str, bytes]:
    """The journal object of pass `seq`: its key, with the bucket, and its bytes.

    Which pass committed last cannot change under the caller. A lower number can no longer commit,
    because this one exists, and a higher one stops this pass at its next check.
    """
    started = conn.execute(_STARTED, {"seq": seq}).fetchone()
    if started is None:
        raise ValueError(f"pass {seq} has no row")
    names = {
        "streams": [i.stream.value for i in intervals],
        "stamps": [i.stamp for i in intervals],
    }
    rows = conn.execute(_ROWS, names).fetchall()
    last = _last(conn)
    data = dump(
        {
            "v": VERSION,
            "seq": seq,
            "manifest": plan.manifest_key.removeprefix("cdn/"),
            "started_at": started[0].isoformat(),
            "written_at": time_text(now),
            "compaction_hour": compaction_hour(plan).isoformat(),
            "after": 0 if last is None else last[0],
            "previous": None if last is None else last[2],
            "intervals": [
                {
                    name: value.isoformat() if isinstance(value, datetime) else value
                    for name, value in zip(_COLUMNS, row, strict=True)
                }
                for row in rows
            ],
        }
    )
    digest = hashlib.sha256(data).hexdigest()[:32]
    return f"cdn/journal/dt={now:%Y-%m-%d}/{digest}.json", data


# --- The way back ----------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Replayed:
    """What a replay added."""

    passes: int
    intervals: int


def behind(conn: Connection, visible: int) -> bool:
    """True if the public pointer names a pass that this ledger never numbered."""
    row = conn.execute(_RESERVED).fetchone()
    assert row is not None
    return bool(visible > row[0])


def lacks(conn: Connection, visible: int) -> bool:
    """True if this ledger has not finished the pass that the public pointer names.

    For a ledger that was just restored. It may hold that pass's number and not what it published:
    a backup can be made between the write of `now.json` and the commit. A ledger that lost nothing
    looks the same after a crash there, and its next pass publishes those rows again, so the guard
    asks `behind`.
    """
    last = _last(conn)
    return last is None or last[0] < visible


def agree(conn: Connection, visible: Now) -> None:
    """Raises Broken if this ledger finished the pass that `visible` names with another manifest.

    For a restored ledger with nothing to replay: no chain is followed then, so nothing else would
    notice a backup of another history whose numbers are high enough.
    """
    row = conn.execute(_MANIFEST, {"seq": visible.seq}).fetchone()
    if row is not None and row[0] != f"cdn/{visible.manifest}":
        raise Broken(f"the ledger's pass {visible.seq} is not the one that now.json names")


def _read(get: Get, key: str) -> dict[str, Any]:
    data = get(f"cdn/{key}")
    if data is None:
        raise Broken(f"{key} is missing")
    if hashlib.sha256(data).hexdigest()[:32] != key.rsplit("/", 1)[-1].removesuffix(".json"):
        raise Broken(f"{key} is not the hash of its bytes")
    value = json.loads(data)
    if not isinstance(value, dict) or cast("dict[str, Any]", value).get("v") != VERSION:
        raise Broken(f"{key} is not a version {VERSION} journal object")
    return cast("dict[str, Any]", value)


def _missing(
    get: Get, visible: Now, last: tuple[int, str, str | None] | None
) -> Iterator[tuple[str, dict[str, Any]]]:
    """The journal objects of every pass after `last`, newest first, each with its key. One at a
    time: without a backup there is one for every pass since the first. Raises Broken at the end
    if the chain does not lead to `last`, so the caller must be able to undo what it did."""
    key = visible.journal
    if key is None:
        raise Broken("now.json names no journal")
    above = visible.seq + 1
    while True:
        record = _read(get, key)
        seq, manifest = record["seq"], record["manifest"]
        if above == visible.seq + 1 and (seq, manifest) != (visible.seq, visible.manifest):
            raise Broken(f"{key} is not the journal of the pass that now.json names")
        if seq >= above:
            raise Broken(f"{key} does not come before the pass that names it")
        if last is not None and seq <= last[0]:
            if (seq, f"cdn/{manifest}") != last[:2]:
                raise Broken(f"the ledger's last pass, {last[0]}, was never public")
            return
        yield key, record
        above = seq
        if record["previous"] is None:
            if record["after"] != (0 if last is None else last[0]):
                raise Broken(f"nothing is known of pass {record['after']}")
            return
        key = record["previous"]


def replay(conn: Connection, get: Get, visible: Now) -> Replayed:
    """Bring this ledger up to the pass that `visible` names. `get` reads the store.

    The caller has opened a transaction, holds publish.LOCK and publish.SERIAL in it, and rolls it
    back if this raises Broken.
    """
    if not lacks(conn, visible.seq):
        raise Broken("the ledger has the pass that now.json names")
    passes = intervals = 0
    for key, record in _missing(get, visible, _last(conn)):
        passes += 1
        values = {
            "seq": record["seq"],
            "manifest": f"cdn/{record['manifest']}",
            "started_at": record["started_at"],
            "written_at": record["written_at"],
            # `layout` and `compaction_hour` are what the publisher reads of a finished pass.
            "objects": Jsonb(
                {
                    "layout": 2,
                    "compaction_hour": record["compaction_hour"],
                    "journal": key,
                    "replayed": True,
                }
            ),
        }
        if conn.execute(_PASS, values).rowcount != 1:
            raise Broken(f"pass {record['seq']} is finished here with another history")
        for row in record["intervals"]:
            if conn.execute(_INTERVAL, {**row, **values}).rowcount != 1:
                raise Broken(f"{row['stream']} {row['stamp']} was published by an older pass")
            intervals += 1
    return Replayed(passes, intervals)


def relist(conn: Connection, *, now: datetime | None = None) -> int:
    """List every file between the oldest and the newest known one of its stream that a rebuilt
    ledger does not have. Returns how many. Needed after a backup with nothing to replay too: a file
    that came late, after that backup, is behind the newest one all the same."""
    holes = [
        Listing(Stream(stream), stamp, stamps.file_url(Stream(stream), stamp), None, None)
        for stream, stamp in conn.execute(_HOLES).fetchall()
    ]
    return fence.enlist(conn, holes, now=now)
