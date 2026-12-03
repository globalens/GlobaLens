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
from worker.store import FolderStore

from .signed_bucket import signed_bucket
from .test_r2_pipeline import finish

MINUTE = timedelta(minutes=1)
HOUR = timedelta(hours=1)


def arrivals(stamp: datetime, mode: str) -> dict[Stream, datetime]:
    if mode == "paired":
        return {stream: stamp + 3 * MINUTE for stream in Stream}
    translated = (
        stamp + 22 * MINUTE if mode == "split" else stamp.replace(minute=0) + HOUR + 20 * MINUTE
    )
    return {Stream.ENGLISH: stamp + MINUTE, Stream.TRANSLATED: translated}


def replay(
    conn: psycopg.Connection[Any],
    fixtures: Path,
    start: datetime,
    delayed: set[datetime],
    mode: str,
    hours: int = 2,
    output: Path | None = None,
) -> dict[str, Any]:
    events: defaultdict[datetime, list[tuple[datetime, Stream]]] = defaultdict(list)
    for q in range(hours * 4):
        stamp = start + q * 15 * MINUTE
        schedule = arrivals(stamp, mode if stamp in delayed else "paired")
        for stream, at in schedule.items():
            events[at].append((stamp, stream))
        if stamp in delayed and mode != "paired":
            events[stamp + 16 * MINUTE]
    for h in range(hours + (1 if hours == 2 else 2)):
        events[start + h * HOUR + 15 * MINUTE]
    if output is not None:
        output.mkdir(mode=0o700)
        (output / "snapshots").mkdir()
    target = min(delayed)
    source_digests: dict[str, bytes] = {}
    by_stamp: defaultdict[datetime, Counter[str]] = defaultdict(Counter)
    by_cut: defaultdict[datetime, Counter[str]] = defaultdict(Counter)
    visible: set[tuple[Stream, datetime]] = set()
    first_visible: dict[Stream, datetime] = {}
    passes = 0
    max_metadata = 0
    mixed = Counter[str]()
    with signed_bucket(None if output is None else FolderStore(output / "objects")) as (
        capture,
        client,
    ):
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
            # A complete missed sealing window every other hour. Tier 1 keeps loading inputs.
            if mode == "outage" and dataplane.cut_of(at).hour % 2 and at < start + hours * HOUR:
                continue
            before = len(capture.puts)
            capture.lose_pointer_reply = (
                mode == "lost-response" and (target, Stream.TRANSLATED) in loads
            )
            result = finish(publish.run_pass(conn, store, plane, clock=lambda t=at: t))
            if result.outcome is publish.Outcome.IDLE:
                continue
            assert result.outcome is publish.Outcome.PUBLISHED and result.plan is not None
            stamps_added = {row.stamp for row in result.published}
            assert mode == "outage" or len(stamps_added) <= 1
            added = next(iter(stamps_added), None)
            kinds = {put.key: put.kind for put in result.plan.puts}
            for key, _ in capture.puts[before:]:
                kind = "now" if key == dataplane.NOW_KEY else kinds[key]
                if kind.startswith("hour-") or added is None:
                    by_cut[result.plan.cut][kind] += 1
                elif len(stamps_added) > 1:
                    # Mixed recovery passes share metadata. Count every PUT without assigning
                    # a shared attempt to an arbitrary stamp or borrowing a compaction allowance.
                    mixed[kind] += 1
                else:
                    by_stamp[added][kind] += 1
            for row in result.published:
                visible.add((row.stream, row.stamp))
                if row.stamp == target:
                    first_visible[row.stream] = at
            cold = dataplane.cold_start(capture.store.get)
            assert cold.intervals == {(s, t) for s, t in visible if t >= dataplane.window_start(at)}
            max_metadata = max(max_metadata, sum(cold.sizes.values()))
            passes += 1
            if output is not None:
                (output / "snapshots" / f"{result.seq}.json").write_bytes(result.plan.now)

        statuses = Counter(status for _, status in capture.puts)
        assert (statuses[412], statuses[500]) == ((1, 1) if mode == "lost-response" else (0, 0))
        assert len(visible) == hours * 8
        if mode != "outage":
            assert first_visible == {
                Stream.ENGLISH: target + (3 if mode == "paired" else 16) * MINUTE,
                Stream.TRANSLATED: arrivals(target, mode)[Stream.TRANSLATED],
            }
        assert sum(
            c.total() for c in (*by_stamp.values(), *by_cut.values())
        ) + mixed.total() == len(capture.puts)
    return {
        "stamp": target.isoformat(),
        "mode": mode,
        "source_sha256": hashlib.sha256(
            b"".join(source_digests[name] for name in sorted(source_digests))
        ).hexdigest(),
        "target": None if mixed else dict(by_stamp[target]),
        "target_total": None if mixed else by_stamp[target].total(),
        "max_interval": None if mixed else max(c.total() for c in by_stamp.values()),
        "max_compaction": max((c.total() for c in by_cut.values()), default=0),
        "put_status": dict(statuses),
        "published": len(visible),
        "passes": passes,
        "max_metadata": max_metadata,
        "mixed_interval_writes": dict(mixed),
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
            result = replay(conn, fixtures, target.replace(minute=0), {target}, mode)
            print("LATE_WRITE_REPLAY", json.dumps(result, sort_keys=True), flush=True)
            assert result["max_interval"] <= 72 and result["max_compaction"] <= 65


def test_full_day_and_outages(
    conn: psycopg.Connection[Any], admin: psycopg.Connection[Any], tmp_path: Path
) -> None:
    """Optionally keep private reader inputs under a new GLOBALENS_LATE_EXPORT directory."""
    fixtures = Path(os.environ["GLOBALENS_FIXTURE_WEEK"])
    start = stamps.parse_stamp("20261110000000")
    delayed = {start + h * HOUR + 45 * MINUTE for h in range(24)}
    root = tmp_path
    if "GLOBALENS_LATE_EXPORT" in os.environ:
        root = Path(os.environ["GLOBALENS_LATE_EXPORT"])
        root.mkdir(mode=0o700)  # exclusively new, private directory
    for mode in ("post-seal", "outage"):
        admin.execute("truncate ingest.interval, ingest.publish_pass")
        result = replay(conn, fixtures, start, delayed, mode, hours=24, output=root / mode)
        print("LATE_DAY_REPLAY", json.dumps(result, sort_keys=True), flush=True)
        assert result["max_metadata"] < 150_000
        assert result["max_compaction"] <= 65
