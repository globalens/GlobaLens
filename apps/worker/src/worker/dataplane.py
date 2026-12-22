"""What a publishing pass writes, worked out from the ledger (docs/design/p1.md §6, §7.5).

`DataPlane.passing` takes the intervals that are ready to publish, the intervals already published
in the window, and the time. It gives the pass every object it must PUT, one at a time, in an
order where each object names only objects before it, and returns `now.json`. Everything follows
from those rows:

- **Units.** A unit is one stamp and the streams published with it in one pass. Its point shard
  and title shards are built from the lake files of its intervals.
- **The hourly cut.** At 15 past the hour, compact the source hour that just ended. Only units
  whose pass was numbered before that cut enter its canonical compaction. Later units get
  independent immutable entries in the hourly manifest. A missed cut retains the original indexed
  units in the hourly manifest. Row identity is unchanged in all three representations.
- **The window.** The 24 closed hours before the cut's hour, and everything after them.
- **Upgrade.** Reuse the preceding writer's last committed immutable entries for its active
  intervals. New entries are reproducible from the ledger and lake files. The process remembers
  entries and already written keys until their intervals leave the window.
- **Memory.** A restart, or a new translation catalogue, builds the whole window again. Only one
  entry's articles and bytes are ever held: an object is stored before the next one is built,
  and an entry is remembered, by its references, once all of its objects are stored.

The time is the database's; each pass passes it in. The pass and its commit are the ledger's
(`worker.ledger.publish`); this module writes nothing.
"""

import hashlib
from collections.abc import Callable, Generator, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from gdelt import Stream

from worker import shards
from worker.ledger.keys import display_key, holds
from worker.manifest import (
    Hour,
    HourManifest,
    Now,
    PassManifest,
    Points,
    Ref,
    StreamClock,
    TitleIndex,
    Unit,
    read_hour_manifest,
    read_now,
    read_pass_manifest,
    read_title_index,
    title_index_bytes,
)
from worker.store import POINTER_KEY
from worker.translation import Catalogue

__all__ = [
    "CUT_AFTER",
    "HOURLY_TITLE_SHARDS",
    "NOW_KEY",
    "WINDOW",
    "ColdStart",
    "Damaged",
    "DataPlane",
    "Interval",
    "Plan",
    "Put",
    "Unusable",
    "cold_start",
    "cut_of",
    "floor_hour",
    "is_content_key",
    "lake_reader",
    "window_start",
]

WINDOW = timedelta(hours=24)
"""How far back the manifests reach: the closed hours before the cut's hour."""

CUT_AFTER = timedelta(minutes=15)
"""How long after the hour the hour before it is closed and compacted. A design value: the
hour's last stamp has had that long to be published."""

NOW_KEY = POINTER_KEY
"""The one object that is written over: always last in a pass."""

HOURLY_TITLE_SHARDS = 56
"""A scheduled hour can write 56 cell title objects plus seven other objects: its point shard,
country titles, title index, hourly manifest, pass manifest, journal and pointer. The two remaining
writes below the design ceiling of 65 allow a bounded retry."""

# A split stamp can have two separate passes. Each may need its own point, country,
# index, hourly manifest, pass manifest, journal and pointer.
_SINGLE_STREAM_TITLE_SHARDS = 25
_PAIRED_TITLE_SHARDS = 57

_HOUR = timedelta(hours=1)
_STREAMS = tuple(Stream)

ReadLake = Callable[[str], tuple[bytes, bytes]]
"""From an interval's `parquet_key` to the bytes of its facts and display files."""


def floor_hour(time: datetime) -> datetime:
    return time.replace(minute=0, second=0, microsecond=0)


def cut_of(now: datetime) -> datetime:
    """The latest hourly cut at or before `now`: a whole hour plus CUT_AFTER."""
    return floor_hour(now - CUT_AFTER) + CUT_AFTER


def window_start(now: datetime) -> datetime:
    """The first stamp of the window: intervals before it are not shown."""
    return floor_hour(cut_of(now)) - WINDOW


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:32]


def object_key(folder: str, day: datetime, data: bytes, extension: str) -> str:
    """Where an object is stored: under `cdn/live/`, its day, its folder and its hash."""
    return f"cdn/live/dt={day:%Y-%m-%d}/{folder}/{_digest(data)}.{extension}"


def is_content_key(key: str, data: bytes) -> bool:
    """True when `key` ends in the hash of `data`, as every object but `now.json` must."""
    name = key.rsplit("/", 1)[-1]
    return name.split(".", 1)[0] == _digest(data)


def _public(key: str) -> str:
    """A stored key as the manifests write it: relative to the `cdn` bucket."""
    if not key.startswith("cdn/"):
        raise ValueError(f"not a data-plane key: {key!r}")
    return key.removeprefix("cdn/")


class Unusable(Exception):
    """Lake files that are missing, or are not the bytes their key was made from."""


def lake_reader(get: Callable[[str], bytes | None]) -> ReadLake:
    """Reads an interval's two lake files from an object store. A store that cannot be reached
    raises its own error: that says nothing about the file."""

    def read(parquet_key: str) -> tuple[bytes, bytes]:
        facts = get(parquet_key)
        display = get(display_key(parquet_key))
        if facts is None or display is None:
            raise Unusable("a lake file is missing")
        if not holds(parquet_key, facts, display):
            raise Unusable("the lake files are not the bytes that were written")
        return facts, display

    return read


@dataclass(frozen=True, slots=True)
class Interval:
    """A ledger row as the publisher sees it. `seq` and `published_at` are set once it is
    published."""

    stream: Stream
    stamp: datetime
    parquet_key: str
    listed_at: datetime
    seq: int | None = None
    published_at: datetime | None = None
    pass_started_at: datetime | None = None
    compacted: bool = True


class Damaged(Exception):
    """One interval's lake files cannot be used, so no pass can include it. `reason` holds no
    text from the file."""

    def __init__(self, interval: Interval, reason: str) -> None:
        super().__init__(f"{interval.stream.value} {interval.stamp:%Y-%m-%d %H:%M}: {reason}")
        self.interval = interval
        self.reason = reason


@dataclass(frozen=True, slots=True)
class Put:
    """One object to write: its key (with the bucket), its bytes, and its class in the write
    log."""

    key: str
    data: bytes
    kind: str


Shown = tuple[Stream, datetime, str]
"""An interval in the window and the lake files it was built from."""


@dataclass(frozen=True, slots=True)
class Plan:
    """What one pass writes."""

    kinds: Mapping[str, str]  # every object the pass was given, in order: its key and its class
    now: bytes  # now.json, written to NOW_KEY after every put
    manifest_key: str  # the pass manifest's key, with the bucket
    named: frozenset[str]  # every key `now.json` reaches, the pass manifest's included
    cut: datetime
    open: tuple[Unit, ...]
    hours: tuple[Hour, ...]
    shown: frozenset[Shown] = frozenset()  # every interval in the window
    puts: tuple[Put, ...] = ()  # from `DataPlane.plan` only: a pass never holds them all


@dataclass(frozen=True, slots=True)
class _Built:
    """An entry whose objects are all in the store."""

    entry: Unit | Hour
    keys: frozenset[str]


class _LegacySnapshot:
    """Immutable entries from the final committed pass before the layout change."""

    def __init__(
        self, seq: int, key: str, get: Callable[[str], bytes | None], since: datetime
    ) -> None:
        self.seq = seq
        self.key = key
        self.since = since
        self.entries: list[tuple[frozenset[tuple[Stream, datetime]], _Built]] = []

        def load(stored: str) -> bytes:
            data = get(stored)
            if data is None or not is_content_key(stored, data):
                raise ValueError("legacy publisher manifest is missing or has a different hash")
            return data

        manifest = read_pass_manifest(load(key))
        if manifest.seq != seq:
            raise ValueError("legacy publisher manifest differs from the ledger pass")
        blocks: list[Unit | Hour] = []
        if manifest.hour:
            blocks.extend(read_hour_manifest(load("cdn/" + manifest.hour)).hours)
        blocks.extend(manifest.open)
        for block in blocks:
            if (block.hour if isinstance(block, Hour) else block.stamp) < since:
                continue  # Its unneeded title index may already have aged out of storage.
            names = {"cdn/" + block.points.ref.key}
            if isinstance(block, Hour):
                index_key = "cdn/" + block.titles.key
                names.add(index_key)
                hour, index = read_title_index(load(index_key))
                if hour != block.hour:
                    raise ValueError("legacy title index names another hour")
                coverage = frozenset(
                    (s, stamp) for s, stamps in block.stamps.items() for stamp in stamps
                )
            else:
                index = block.titles
                coverage = frozenset((s, block.stamp) for s in block.streams)
            names.update("cdn/" + ref.key for ref in index.cells.values())
            if index.country:
                names.add("cdn/" + index.country.key)
            self.entries.append((coverage, _Built(block, frozenset(names))))

    def window(self, since: datetime, expected: set[tuple[Stream, datetime]]) -> list[_Built]:
        entries: list[_Built] = []
        found: set[tuple[Stream, datetime]] = set()
        for covered, block in self.entries:
            if covered and min(stamp for _, stamp in covered) >= since:
                if found.intersection(covered):
                    raise ValueError("overlapping coverage in the legacy publisher manifest")
                entries.append(block)
                found.update(covered)
        if found != expected:
            raise ValueError("legacy publisher coverage differs from the ledger")
        return entries


class DataPlane:
    """Builds the pass plans of one publisher, and remembers what it built."""

    def __init__(self, read_lake: ReadLake) -> None:
        self.read_lake = read_lake
        self._built: dict[tuple[object, ...], _Built] = {}
        self._written: set[str] = set()
        self._last_cut: datetime | None = None
        self._shown: frozenset[Shown] = frozenset()
        self._legacy: _LegacySnapshot | None = None

        self._translations = Catalogue()
        self._translations_changed = False

    def set_translations(self, catalogue: Catalogue) -> None:
        """A pass sees one immutable review snapshot. Retry it until its pointer commits."""
        if self._translations.version != catalogue.version:
            self._translations = catalogue
            self._translations_changed = True
            self._built.clear()

    def use_legacy(
        self, record: tuple[int, str] | None, get: Callable[[str], bytes | None], since: datetime
    ) -> None:
        """Keep pre-upgrade references until their source intervals expire."""
        if record is None:
            self._legacy = None
        elif self._legacy is None or self._legacy.key != record[1] or since < self._legacy.since:
            self._legacy = _LegacySnapshot(*record, get, since)

    def due(self, now: datetime, ready: Sequence[Interval], published: Sequence[Interval]) -> bool:
        """True when a pass has something to write: intervals are ready, or the window holds
        something and a cut has passed since the last pass, or holds an interval that pass did
        not show, because it was set aside then and is repaired now."""
        if ready:
            return True
        start = window_start(now)
        window = {(i.stream, i.stamp, i.parquet_key) for i in published if i.stamp >= start}
        return bool(window) and (
            self._translations_changed or cut_of(now) != self._last_cut or not window <= self._shown
        )

    def committed(self, plan: Plan) -> None:
        """The pass that wrote `plan` has committed: everything it names exists."""
        self._written = set(plan.named)
        self._last_cut = plan.cut
        self._shown = plan.shown
        self._translations_changed = False

    def plan(
        self,
        *,
        seq: int,
        now: datetime,
        ready: Sequence[Interval],
        published: Sequence[Interval],
    ) -> Plan:
        """The whole of a pass at once, with its objects in `puts`: for tests and fixtures."""
        puts: list[Put] = []
        steps = self.passing(seq=seq, now=now, ready=ready, published=published)
        while True:
            try:
                puts.append(next(steps))
            except StopIteration as done:
                return replace(done.value, puts=tuple(puts))

    def _give(self, put: Put, kinds: dict[str, str]) -> Generator[Put]:
        """Give one object to the pass, unless the store has it. The pass asks for the next one
        only when this one is stored, so a pass that dies here leaves it unrecorded."""
        if put.key not in self._written:
            yield put
            self._written.add(put.key)
            kinds[put.key] = put.kind

    def passing(
        self,
        *,
        seq: int,
        now: datetime,
        ready: Sequence[Interval],
        published: Sequence[Interval],
    ) -> Generator[Put, None, Plan]:
        """The objects of pass `seq` at time `now`, one at a time, and then its `now.json`. The
        caller must have stored an object before it takes the next. Raises Damaged for the first
        interval whose lake files cannot be used."""
        cut = cut_of(now)
        top = floor_hour(cut)
        start = top - WINDOW

        units: dict[tuple[int, datetime], list[Interval]] = {}
        existing: set[tuple[Stream, datetime]] = set()
        for interval in published:
            if interval.seq is None or interval.published_at is None:
                raise ValueError(f"{interval.stream} {interval.stamp} is not published")
            if interval.stamp >= start:
                if self._legacy is not None and interval.seq <= self._legacy.seq:
                    existing.add((interval.stream, interval.stamp))
                else:
                    units.setdefault((interval.seq, interval.stamp), []).append(interval)
        for interval in ready:
            if interval.stamp >= start:
                units.setdefault((seq, interval.stamp), []).append(interval)

        compacted: dict[datetime, list[Interval]] = {}
        unmerged: list[list[Interval]] = []
        new_unit = False
        for (unit_seq, stamp), group in sorted(
            units.items(), key=lambda item: (item[0][1], item[0][0])
        ):
            hour = floor_hour(stamp)
            first = group[0]
            began = first.pass_started_at or first.published_at or now
            if (
                hour < top
                and began < hour + _HOUR + CUT_AFTER
                and (hour == top - _HOUR or first.compacted)
            ):
                compacted.setdefault(hour, []).extend(group)
            else:
                # Use the same indexed entry from first publication until it seals or expires.
                unmerged.append(group)
                new_unit |= unit_seq == seq

        kinds: dict[str, str] = {}
        used: set[tuple[object, ...]] = set()
        built = self._legacy.window(start, existing) if self._legacy is not None else []
        for hour in sorted(compacted):
            built.append(
                (yield from self._indexed(hour, compacted[hour], used, kinds, compact=True))
            )
        for group in unmerged:
            hour = floor_hour(group[0].stamp)
            built.append((yield from self._indexed(hour, group, used, kinds, compact=False)))
        for signature in list(self._built):
            if signature not in used:
                del self._built[signature]

        named: set[str] = set()
        for item in built:
            named |= item.keys
        hours = tuple(
            sorted(
                (item.entry for item in built if isinstance(item.entry, Hour)),
                key=lambda item: item.hour,
            )
        )
        unit_entries = tuple(
            sorted(
                (item.entry for item in built if isinstance(item.entry, Unit)),
                key=lambda item: item.stamp,
            )
        )

        hour_key = None
        if hours:
            data = HourManifest(cut=cut, hours=hours).bytes()
            hour_key = object_key("manifest", cut, data, "json")
            named.add(hour_key)
            kind = "unit-manifest" if new_unit else "hour-manifest"
            yield from self._give(Put(hour_key, data, kind), kinds)
        manifest = PassManifest(
            seq=seq,
            written_at=now,
            hour=None if hour_key is None else _public(hour_key),
            open=unit_entries,
        ).bytes()
        manifest_key = object_key("manifest", now, manifest, "json")
        named.add(manifest_key)
        yield from self._give(Put(manifest_key, manifest, "manifest"), kinds)

        clocks: dict[Stream, StreamClock | None] = dict.fromkeys(_STREAMS)
        for interval in [*published, *ready]:
            if interval.stamp < start:
                continue
            clock = clocks[interval.stream]
            if clock is None or interval.stamp > clock.stamp:
                clocks[interval.stream] = StreamClock(interval.stamp, interval.listed_at)
        now_json = Now(seq=seq, written_at=now, manifest=_public(manifest_key), streams=clocks)

        return Plan(
            kinds=kinds,
            now=now_json.bytes(),
            manifest_key=manifest_key,
            named=frozenset(named),
            cut=cut,
            open=unit_entries,
            hours=hours,
            shown=frozenset(
                (i.stream, i.stamp, i.parquet_key) for i in [*published, *ready] if i.stamp >= start
            ),
        )

    def _articles(self, intervals: Iterable[Interval]) -> list[shards.Article]:
        articles: list[shards.Article] = []
        for interval in sorted(intervals, key=lambda i: (i.stamp, _STREAMS.index(i.stream))):
            try:
                facts, display = self.read_lake(interval.parquet_key)
            except Unusable as error:
                raise Damaged(interval, str(error)) from None
            try:
                articles += shards.read_articles(interval.stream, interval.stamp, facts, display)
            except MemoryError:
                raise  # that is this process, not the file
            except Exception as error:
                reason = f"the lake files cannot be read: {type(error).__name__}"
                raise Damaged(interval, reason) from error
        return articles

    def _objects(
        self,
        articles: list[shards.Article],
        day: datetime,
        kinds: dict[str, str],
        *,
        compact: bool,
        limit: int,
    ) -> Generator[Put, None, tuple[Points, TitleIndex]]:
        prefix = "hour-" if compact else ""
        point = shards.point_shard(articles)
        points_key = object_key("hour", day, point.data, "arrow")
        yield from self._give(Put(points_key, point.data, prefix + "points"), kinds)
        cells: dict[int, Ref] = {}
        title_cells, country = shards.title_shards(
            articles, limit=limit, catalogue=self._translations
        )
        for shard in title_cells:
            key = object_key("hour", day, shard.data, "arrow")
            yield from self._give(Put(key, shard.data, prefix + "titles"), kinds)
            for cell in shard.cells:
                cells[cell] = Ref(_public(key), len(shard.data), shard.rows)
        country_ref = None
        if country is not None:
            key = object_key("hour", day, country.data, "arrow")
            yield from self._give(Put(key, country.data, prefix + "country"), kinds)
            country_ref = Ref(_public(key), len(country.data), country.rows)
        points = Points(
            ref=Ref(_public(points_key), len(point.data), point.rows),
            points=point.points,
            areas=point.areas,
        )
        return points, TitleIndex(cells=dict(sorted(cells.items())), country=country_ref)

    def _indexed(
        self,
        hour: datetime,
        intervals: list[Interval],
        used: set[tuple[object, ...]],
        kinds: dict[str, str],
        *,
        compact: bool,
    ) -> Generator[Put, None, _Built]:
        signature: tuple[object, ...] = (
            "hour" if compact else "unit",
            hour,
            frozenset((i.stream, i.stamp, i.parquet_key) for i in intervals),
        )
        used.add(signature)
        cached = self._built.get(signature)
        if cached is None:
            limit = HOURLY_TITLE_SHARDS
            if not compact:
                limit = _SINGLE_STREAM_TITLE_SHARDS if len(intervals) == 1 else _PAIRED_TITLE_SHARDS
            points, titles = yield from self._objects(
                self._articles(intervals), hour, kinds, compact=compact, limit=limit
            )
            index = title_index_bytes(hour, titles)
            index_key = object_key("hour", hour, index, "json")
            kind = "hour-index" if compact else "index"
            yield from self._give(Put(index_key, index, kind), kinds)
            stamps: dict[Stream, tuple[datetime, ...]] = {
                stream: tuple(sorted(i.stamp for i in intervals if i.stream is stream))
                for stream in _STREAMS
            }
            entry = Hour(
                hour=hour,
                stamps=stamps,
                points=points,
                titles=Ref(_public(index_key), len(index), 0),
            )
            refs = [
                points.ref,
                *titles.cells.values(),
                *([titles.country] if titles.country else []),
            ]
            cached = _Built(entry, frozenset({index_key, *("cdn/" + ref.key for ref in refs)}))
            self._built[signature] = cached
        return cached


# --- What a cold client reads --------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class ColdStart:
    """What a client that starts cold reads before it can draw: `now.json`, two manifests,
    and every point shard they name, newest first."""

    now: Now
    manifest: PassManifest
    hourly: HourManifest | None
    sizes: Mapping[str, int]  # bytes of now.json and of each manifest
    points: tuple[tuple[datetime, Points], ...]  # (stamp or hour, shard), newest first
    intervals: frozenset[tuple[Stream, datetime]]  # every interval it can reach


def cold_start(get: Callable[[str], bytes | None]) -> ColdStart:
    """Follow `now.json` the way a cold client does. Raises LookupError if anything it names
    is missing."""

    def fetch(key: str) -> bytes:
        data = get(key)
        if data is None:
            raise LookupError(f"{key} is named and missing")
        return data

    now_data = fetch(NOW_KEY)
    now = read_now(now_data)
    manifest_data = fetch("cdn/" + now.manifest)
    manifest = read_pass_manifest(manifest_data)
    sizes = {"now": len(now_data), "manifest": len(manifest_data), "hourly": 0}
    hourly = None
    reached: set[tuple[Stream, datetime]] = set()
    points: list[tuple[datetime, Points]] = []
    if manifest.hour is not None:
        hourly_data = fetch("cdn/" + manifest.hour)
        hourly = read_hour_manifest(hourly_data)
        sizes["hourly"] = len(hourly_data)
        for hour in hourly.hours:
            newest = max(stamp for stamps in hour.stamps.values() for stamp in stamps)
            points.append((newest, hour.points))
            for stream, stamps in hour.stamps.items():
                reached |= {(stream, stamp) for stamp in stamps}
    for unit in manifest.open:
        points.append((unit.stamp, unit.points))
        reached |= {(stream, unit.stamp) for stream in unit.streams}
    points.sort(key=lambda item: item[0], reverse=True)
    return ColdStart(
        now=now,
        manifest=manifest,
        hourly=hourly,
        sizes=sizes,
        points=tuple(points),
        intervals=frozenset(reached),
    )
