"""An explicit private-fixture replay. Run with mise exec -- uv run pytest -qs <this file>.

GLOBALENS_FIXTURE_WEEK names an existing local GKG week. For each UTC day the largest archive
before 23:00 selects a stamp and two consecutive hours. The response log counts every actual
signed PUT, including rejected SDK retries. Output consists of aggregate counts and a digest.
"""

import hashlib
import json
import os
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import psycopg
from gdelt import Stream
from worker import dataplane, stamps
from worker.ledger import fence, publish, tier1
from worker.r2 import R2Store

from .signed_bucket import signed_bucket
from .test_r2_pipeline import finish

MINUTE = timedelta(minutes=1)
HOUR = timedelta(hours=1)


def arrivals(stamp: datetime, target: datetime, mode: str) -> dict[Stream, datetime]:
    if stamp != target or mode == "paired":
        return {stream: stamp + 3 * MINUTE for stream in Stream}
    translated = (
        stamp + 22 * MINUTE if mode == "split" else stamp.replace(minute=0) + HOUR + 20 * MINUTE
    )
    return {Stream.ENGLISH: stamp + MINUTE, Stream.TRANSLATED: translated}


def replay(
    conn: psycopg.Connection[Any], fixtures: Path, target: datetime, mode: str
) -> dict[str, Any]:
    events: defaultdict[datetime, list[tuple[datetime, Stream]]] = defaultdict(list)
    start = target.replace(minute=0)
    for q in range(8):
        stamp = start + q * 15 * MINUTE
        for stream, at in arrivals(stamp, target, mode).items():
            events[at].append((stamp, stream))
    if mode != "paired":
        events[target + 16 * MINUTE]  # wake at the ready deadline
    for h in range(3):
        events[start + h * HOUR + 15 * MINUTE]

    source_digests: dict[str, bytes] = {}
    by_stamp: defaultdict[datetime, Counter[str]] = defaultdict(Counter)
    by_cut: defaultdict[datetime, Counter[str]] = defaultdict(Counter)
    visible: set[tuple[Stream, datetime]] = set()
    first_visible: dict[Stream, datetime] = {}
    with signed_bucket() as (capture, client):
        store = R2Store({bucket: client for bucket in ("raw", "lake", "cdn")})
        plane = dataplane.DataPlane(dataplane.lake_reader(store.get))
        for at, loads in sorted(events.items()):
            for stamp, stream in loads:
                suffix = ".translation" if stream is Stream.TRANSLATED else ""
                name = f"{stamp:%Y%m%d%H%M%S}{suffix}.gkg.csv.zip"
                body = (fixtures / name).read_bytes()
                source_digests[name] = hashlib.sha256(body).digest()
                url = stamps.file_url(stream, stamp)
                md5 = hashlib.md5(body, usedforsecurity=False).hexdigest()
                fence.enlist(conn, [fence.Listing(stream, stamp, url, len(body), md5)], now=at)
                before = len(capture.puts)
                assert (
                    finish(tier1.walk(conn, store, lambda _, b=body: b, clock=lambda t=at: t))
                    is tier1.Outcome.LOADED
                )
                for key, _ in capture.puts[before:]:
                    by_stamp[stamp][key.split("/", 1)[0]] += 1
            before = len(capture.puts)
            capture.lose_pointer_reply = (
                mode == "lost-response" and (target, Stream.TRANSLATED) in loads
            )
            result = finish(publish.run_pass(conn, store, plane, clock=lambda t=at: t))
            if result.outcome is publish.Outcome.IDLE:
                continue
            assert result.outcome is publish.Outcome.PUBLISHED and result.plan is not None
            stamps_added = {row.stamp for row in result.published}
            assert len(stamps_added) <= 1, "each scheduled arrival has a unique source stamp"
            added = next(iter(stamps_added), None)
            kinds = {put.key: put.kind for put in result.plan.puts}
            for key, _ in capture.puts[before:]:
                kind = "now" if key == dataplane.NOW_KEY else kinds[key]
                if kind.startswith("hour-") or added is None:
                    by_cut[result.plan.cut][kind] += 1
                else:
                    by_stamp[added][kind] += 1
            for row in result.published:
                visible.add((row.stream, row.stamp))
                if row.stamp == target:
                    first_visible[row.stream] = at
            cold = dataplane.cold_start(capture.objects.get)
            assert cold.intervals == visible

        statuses = Counter(status for _, status in capture.puts)
        assert (statuses[412], statuses[500]) == ((1, 1) if mode == "lost-response" else (0, 0))
        assert len(visible) == 16
        assert first_visible == {
            Stream.ENGLISH: target + (3 if mode == "paired" else 16) * MINUTE,
            Stream.TRANSLATED: arrivals(target, target, mode)[Stream.TRANSLATED],
        }
        assert sum(c.total() for c in (*by_stamp.values(), *by_cut.values())) == len(capture.puts)
    return {
        "stamp": target.isoformat(),
        "mode": mode,
        "source_sha256": hashlib.sha256(
            b"".join(source_digests[name] for name in sorted(source_digests))
        ).hexdigest(),
        "target": dict(by_stamp[target]),
        "target_total": by_stamp[target].total(),
        "max_interval": max(c.total() for c in by_stamp.values()),
        "max_compaction": max((c.total() for c in by_cut.values()), default=0),
        "put_status": dict(statuses),
        "published": len(visible),
    }


def test_seven_daily_peaks(conn: psycopg.Connection[Any], admin: psycopg.Connection[Any]) -> None:
    fixtures = Path(os.environ["GLOBALENS_FIXTURE_WEEK"])
    by_day: defaultdict[datetime, list[tuple[int, datetime]]] = defaultdict(list)
    for archive in fixtures.glob("*.gkg.csv.zip"):
        stamp = stamps.parse_stamp(archive.name[:14])
        if stamp.hour < 23:
            by_day[datetime(stamp.year, stamp.month, stamp.day, tzinfo=UTC)].append(
                (archive.stat().st_size, stamp)
            )
    assert len(by_day) == 7
    for _, archives in sorted(by_day.items()):
        target = max(archives)[1]
        for mode in ("paired", "split", "post-seal", "lost-response"):
            admin.execute("truncate ingest.interval, ingest.publish_pass")
            result = replay(conn, fixtures, target, mode)
            print("LATE_WRITE_REPLAY", json.dumps(result, sort_keys=True), flush=True)
            assert result["max_interval"] <= 72 and result["max_compaction"] <= 65
