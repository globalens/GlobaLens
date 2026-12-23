"""What must be true: at every moment of a run, and at its end.

**At every moment** `Auditor` follows the ledger through a trigger that records each row a commit
changed and which session changed it, and keeps its own idea of who holds which lease. After every
lasting effect it checks:

- a row moves only along the arrows of the state machine, and a published row never moves again;
- a lease is given only on a row that nobody holds, or whose lease has run out;
- a row under a lease is changed only by the session that was given that lease;
- published rows and their finished pass appear together, and only the newest pass finishes;
- a row never names an object that is not in the store;
- `now.json` never goes back to an older pass, and everything it leads to is there and is the hash
  of its name;
- every new page is right by itself: each file that was published when its pass began is on it once,
  no other file but those the pass publishes, and behind them exactly the feed's articles, each at
  its place.

**At the end** `Final` is read twice: the site's files when the day has settled, and the tables when
the last gap is recorded. Two runs over the same feed must give the same digests, and each must
agree with what the feed says should be there, article by article.
"""

import hashlib
import json
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import psycopg
from gdelt import Stream
from worker import shards
from worker.dataplane import cold_start
from worker.ledger import keys
from worker.manifest import (
    Hour,
    Now,
    StreamClock,
    read_hour_manifest,
    read_now,
    read_pass_manifest,
    read_title_index,
)

from apps.worker.chaos.world import File, Kind, World

__all__ = ["Auditor", "Final", "Site", "Tables", "read_site", "read_tables"]

Row = dict[str, Any]
Key = tuple[Stream, datetime]

ARROWS = {
    ("listed", "fetched"), ("fetched", "verified"), ("verified", "loaded"),
    ("loaded", "published"),
    ("fetched", "listed"),  # what was downloaded is not what was listed
    ("listed", "gap"), ("verified", "dead"),
}  # fmt: skip

LOST_ON_PURPOSE = {Kind.LAKE_LOST, Kind.ALL_LOST, Kind.ZIP_LOST, Kind.ZIP_GONE}


def _time(text: str | None) -> datetime | None:
    return None if text is None else datetime.fromisoformat(text)


@dataclass(frozen=True)
class _Entry:
    """One entry of the hourly manifest, with every object that it names."""

    hour: datetime
    files: list[Key]
    points: list[shards.PointRow]
    areas: list[shards.AreaRow]
    titles: list[tuple[shards.TitleRow, frozenset[int] | None]]  # and the cells it is listed for
    objects: list[tuple[str, str]]  # each name, and the hash of the bytes

    def misplaced(self) -> int:
        """Headlines that a reader who opens their town would not find."""
        cell = {(point.iv, point.key): point.cell for point in self.points}
        return sum(
            cells is not None and cell.get((title.iv, title.key)) not in cells
            for title, cells in self.titles
        )


def _read_entry(get: Callable[[str], bytes | None], hour: Hour) -> _Entry:
    objects: list[tuple[str, str]] = []

    def fetch(ref: str) -> bytes:
        data = get(f"cdn/{ref}")
        if data is None:
            raise LookupError(f"{ref} is named and missing")
        objects.append((ref, hashlib.sha256(data).hexdigest()))
        return data

    points = fetch(hour.points.ref.key)
    _, index = read_title_index(fetch(hour.titles.key))
    cells: dict[str, set[int]] = {}
    for cell, ref in index.cells.items():
        cells.setdefault(ref.key, set()).add(cell)
    titles: list[tuple[shards.TitleRow, frozenset[int] | None]] = []
    for ref in sorted(cells):
        titles += [(title, frozenset(cells[ref])) for title in shards.read_titles(fetch(ref))]
    if index.country is not None:
        titles += [(title, None) for title in shards.read_titles(fetch(index.country.key))]
    return _Entry(
        hour.hour,
        [(stream, stamp) for stream, stamps in hour.stamps.items() for stamp in stamps],
        shards.read_points(points, hour.points.points),
        shards.read_areas(points, hour.points.areas),
        titles,
        objects,
    )


def _against_feed(entry: _Entry, world: World) -> list[str]:
    """What is wrong with the articles behind one entry, held against the feed one by one."""
    mapped: Counter[object] = Counter((point.iv, point.key) for point in entry.points)
    counted: Counter[object] = Counter()
    for area in entry.areas:
        counted[area.kind, area.code] += area.n
    titled: Counter[object] = Counter(
        (title.iv, title.key, title.code or "", title.title) for title, _ in entry.titles
    )
    want_mapped: Counter[object] = Counter()
    want_counted: Counter[object] = Counter()
    want_titled: Counter[object] = Counter()
    for stream, stamp in entry.files:
        iv = shards.interval_index(stamp)
        for article in world.files[stream, stamp].articles:
            key = shards.make_key(stream, article.record)
            if article.geo_type == 4:
                want_mapped[iv, key] += 1
            else:
                want_counted[article.geo_type, article.country] += 1
            if article.title is not None and article.geo_type in (1, 4):
                want_titled[iv, key, article.country, article.title] += 1
    wrong: list[str] = []
    for what, found, want in (
        ("articles on the map", mapped, want_mapped),
        ("articles counted for a country or for none", counted, want_counted),
        ("headlines", titled, want_titled),
    ):
        if found != want:
            wrong.append(
                f"{what} of {entry.hour:%H:%M}: {(want - found).total()} missing, "
                f"{(found - want).total()} too many"
            )
    if lost := entry.misplaced():
        wrong.append(f"headlines of {entry.hour:%H:%M}: {lost} listed under another town")
    return wrong


@dataclass
class _Lease:
    session: int
    token: str


class Auditor:
    """Watches one run. `violations` holds what it found wrong, in the order it happened."""

    def __init__(self, admin: psycopg.Connection[Any], store: Path, world: World) -> None:
        self._admin = admin
        self._store = store
        self._world = world
        self.rows: dict[Key, Row] = {}
        self._leases: dict[Key, _Lease] = {}
        self._finished: set[int] = set()
        self._newest = 0
        self._pointer = b""
        self._sound: set[str] = set()  # objects whose bytes were checked against their name
        self._due: dict[int, frozenset[Key]] = {}  # what was published when a pass began
        self._entries: dict[str, list[str]] = {}  # what was wrong with each entry read so far
        self.seq = 0
        self.violations: list[str] = []
        self.counts: Counter[str] = Counter()

    def wrong(self, what: str) -> None:
        self.violations.append(what)

    def holder(self, key: Key) -> int | None:
        """The session that was last given the row's lease, while the row still carries it."""
        held = self._leases.get(key)
        return None if held is None else held.session

    def held_by(self, session: int) -> list[Key]:
        return [key for key, held in self._leases.items() if held.session == session]

    # --- After each effect ----------------------------------------------------------------

    def after(self, session: int | None, who: str, now: datetime) -> list[tuple[Key, Row]]:
        """Check what the last effect did. Returns the rows it changed."""
        changed: list[tuple[Key, Row]] = []
        records = self._admin.execute(
            "with gone as (delete from chaos.audit returning *) select * from gone order by id"
        ).fetchall()
        marked: set[int] = set()
        for _, writer, table, old, new in records:
            if table == "publish_pass":
                self._pass(old, new)
            elif table == "interval":
                key = (Stream(new["stream"]), datetime.fromisoformat(new["stamp"]))
                self._interval(key, writer, old, new, who, now)
                if new["state"] == "published" and (old is None or old["state"] != "published"):
                    marked.add(new["seq"])
                self.rows[key] = new
                changed.append((key, new))
        for seq in marked:
            if seq not in self._finished:
                self.wrong(f"{who}: rows are published by pass {seq}, which is not finished")
        self.pointer(who)
        return changed

    def _pass(self, old: Row | None, new: Row) -> None:
        seq: int = new["seq"]
        if old is None:
            if seq <= self._newest:
                self.wrong(f"pass number {seq} was taken after {self._newest}")
            self._newest = max(self._newest, seq)
            self._due[seq] = frozenset(
                key for key, row in self.rows.items()
                if row["state"] == "published" and row["aside_at"] is None
            )  # fmt: skip
        if new["finished_at"] is not None:
            if old is not None and old["finished_at"] is not None:
                self.wrong(f"pass {seq} was finished twice")
            if seq != self._newest:
                self.wrong(f"pass {seq} finished after pass {self._newest} had begun")
            self._finished.add(seq)

    def _interval(
        self, key: Key, writer: int, old: Row | None, new: Row, who: str, now: datetime
    ) -> None:
        name = f"{key[0].value} {key[1]:%H:%M}"
        if old is None:
            if new["state"] != "listed" or new["lease_token"] is not None:
                self.wrong(f"{who}: {name} began as {new['state']}")
            return
        was, state = old["state"], new["state"]
        if was != state and (was, state) not in ARROWS:
            self.wrong(f"{who}: {name} went from {was} to {state}")
        if was == "published" and (state, new["seq"]) != (was, old["seq"]):
            self.wrong(f"{who}: {name} was published and is changed")
        token, before = new["lease_token"], old["lease_token"]
        if token is not None and token != before:  # a lease is given
            until = _time(old["lease_until"])
            if before is not None and until is not None and until >= now:
                self.wrong(f"{who}: the lease of {name} was given while another holds it")
            if before is not None:
                self.counts["leases taken over"] += 1
            self._leases[key] = _Lease(writer, token)
            return
        held = self._leases.get(key)
        if before is not None:
            if held is None or held.token != before or held.session != writer:
                self.wrong(f"{who}: changed {name} ({was} to {state}) under another's lease")
        elif was != state and state != "published":
            self.wrong(f"{who}: changed {name} ({was} to {state}) with no lease at all")
        if token is None:
            self._leases.pop(key, None)
        for column in ("raw_key", "parquet_key"):
            named = new[column]
            if named is not None and named != old[column] and not self._has(named):
                self.wrong(f"{who}: {name} names {named}, which is not in the store")

    def _has(self, key: str) -> bool:
        return (self._store / key).is_file()

    def _get(self, key: str) -> bytes | None:
        try:
            return (self._store / key).read_bytes()
        except FileNotFoundError:
            return None

    def pointer(self, who: str) -> None:
        """`now.json` and everything that it leads to."""
        data = self._get("cdn/now.json")
        if data is None or data == self._pointer:
            if data is None and self._pointer:
                self.wrong(f"{who}: now.json is gone")
            return
        self._pointer = data
        self.counts["now.json checked"] += 1
        now = read_now(data)
        if now.seq < self.seq:
            self.wrong(f"{who}: now.json went back from pass {self.seq} to {now.seq}")
        self.seq = now.seq
        missing = [key for key in self._reach(data) if not self._named_well(key)]
        for key in missing[:3]:
            self.wrong(f"{who}: now.json of pass {now.seq} leads to {key}, which is not there")
        if missing:
            return
        self.counts["pages held against the feed"] += 1
        try:
            wrong = self._page(now)
        except (LookupError, ValueError) as error:
            wrong = [f"cannot be read: {type(error).__name__}: {error}"]
        for what in wrong:
            self.wrong(f"{who}: the page of pass {now.seq}: {what}")

    def _page(self, now: Now) -> list[str]:
        """What a visitor sees at this moment, against the ledger and the feed."""
        data = self._get(f"cdn/{now.manifest}")
        assert data is not None
        manifest = read_pass_manifest(data)
        shown = Counter((stream, unit.stamp) for unit in manifest.open for stream in unit.streams)
        wrong = ["still holds units of the old layout"] if manifest.open else []
        if manifest.hour is not None:
            data = self._get(f"cdn/{manifest.hour}")
            assert data is not None
            for hour in read_hour_manifest(data).hours:
                name = json.dumps(hour.json(), sort_keys=True)
                if name not in self._entries:
                    entry = _read_entry(self._get, hour)
                    self._entries[name] = _against_feed(entry, self._world)
                wrong += self._entries[name]
                shown.update(
                    (stream, stamp) for stream, stamps in hour.stamps.items() for stamp in stamps
                )
        # The page reaches back over the 24 hours before the last hourly cut, at 15 past.
        cut = now.written_at - timedelta(minutes=15)
        start = cut.replace(minute=0, second=0, microsecond=0) - timedelta(hours=24)
        due = {key for key in self._due.get(now.seq, frozenset[Key]()) if key[1] >= start}
        for key in sorted(due - set(shown)):
            wrong.append(f"{key[0].value} {key[1]:%H:%M} is published and is not on it")
        for key, times in sorted(shown.items()):
            row, name = self.rows.get(key), f"{key[0].value} {key[1]:%H:%M}"
            if times > 1:
                wrong.append(f"{name} is on it {times} times")
            if row is None or row["state"] not in ("loaded", "published") or key[1] < start:
                wrong.append(f"{name} has no business on it")
        for stream in Stream:
            newest = max((key for key in shown if key[0] is stream), default=None)
            clock = None
            if newest is not None and newest in self.rows:
                listed = datetime.fromisoformat(self.rows[newest]["listed_at"])
                clock = StreamClock(newest[1], listed.replace(microsecond=0))
            if now.streams.get(stream) != clock:
                wrong.append(f"it gives a wrong time for the newest {stream.value} file")
        return wrong

    def _named_well(self, key: str) -> bool:
        if key in self._sound:
            return self._has(key)
        data = self._get(key)
        if data is None:
            return False
        digest = hashlib.sha256(data).hexdigest()[:32]
        if key.rsplit("/", 1)[-1].split(".", 1)[0] != digest:
            self.wrong(f"{key} is not the hash of its bytes")
        self._sound.add(key)
        return True

    def _reach(self, pointer: bytes) -> list[str]:
        """Every key that `now.json` leads to, as far as the files that name them are there."""
        now = read_now(pointer)
        found = [f"cdn/{now.manifest}"]
        if now.journal is not None:
            found.append(f"cdn/{now.journal}")
        data = self._get(found[0])
        if data is None:
            return found
        manifest = read_pass_manifest(data)
        for unit in manifest.open:
            found.append(f"cdn/{unit.points.ref.key}")
        if manifest.hour is None:
            return found
        found.append(f"cdn/{manifest.hour}")
        data = self._get(found[-1])
        if data is None:
            return found
        for hour in read_hour_manifest(data).hours:
            found += [f"cdn/{hour.points.ref.key}", f"cdn/{hour.titles.key}"]
            data = self._get(found[-1])
            if data is not None:
                _, index = read_title_index(data)
                refs = [*index.cells.values(), *([index.country] if index.country else [])]
                found += [f"cdn/{ref.key}" for ref in refs]
        return found


# --- At the end --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Site:
    """What the public files hold when the day has settled."""

    digest: str  # of every object, byte for byte, but for the pass's own number and time
    content: str  # of the rows in them, however they are packed
    objects: int
    articles: int
    lost: int
    doubled: int
    problems: list[str] = field(default_factory=list[str])


def _hash(value: object) -> str:
    text = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(text.encode()).hexdigest()


def read_site(store: Path, world: World) -> Site:
    """Follow `now.json` as a visitor does, read every shard, and hold it against the feed."""

    def get(key: str) -> bytes | None:
        try:
            return (store / key).read_bytes()
        except FileNotFoundError:
            return None

    problems: list[str] = []
    cold = cold_start(get)
    packed: list[object] = []
    found: Counter[tuple[int, int]] = Counter()  # articles with a place on the map
    titled: Counter[tuple[int, int]] = Counter()
    rows: list[object] = []
    areas: Counter[str] = Counter()  # an hour may be packed in one entry or in several
    covered: Counter[Key] = Counter()
    elsewhere_missing = elsewhere_extra = objects = 0
    hours = [] if cold.hourly is None else list(cold.hourly.hours)
    if cold.manifest.open:
        problems.append("the pass manifest still holds units of the old layout")
    for hour in hours:
        entry = _read_entry(get, hour)
        covered.update(entry.files)
        packed.append([hour.json(), entry.objects])
        objects += len(entry.objects)
        for point in entry.points:
            found[point.iv, point.key] += 1
            rows.append(list(point))
        for area in entry.areas:
            areas[f"{hour.hour} {area.kind} {area.code} {area.lang}"] += area.n
        counted = sum(area.n for area in entry.areas)
        expected = sum(
            article.geo_type != 4 for key in entry.files for article in _file(world, key).articles
        )
        elsewhere_missing += max(0, expected - counted)
        elsewhere_extra += max(0, counted - expected)
        for title, _ in entry.titles:
            titled[title.iv, title.key] += 1
            rows.append([title.iv, title.key, title.title, title.url, title.outlet, title.kind,
                         title.code])  # fmt: skip
        if lost := entry.misplaced():
            problems.append(f"{lost} headlines of {hour.hour:%H:%M} are listed under another town")
    want_found: set[tuple[int, int]] = set()
    want_titled: set[tuple[int, int]] = set()
    for (stream, stamp), file in world.files.items():
        iv = shards.interval_index(stamp)
        for article in file.articles:
            key = (iv, shards.make_key(stream, article.record))
            if article.geo_type == 4:
                want_found.add(key)
            if article.title is not None and article.geo_type in (1, 4):
                want_titled.add(key)
    want_covered = {key for key, file in world.files.items() if file.ends == "published"}
    for key in sorted(want_covered ^ set(covered))[:5]:
        word = "is not on the site" if key in want_covered else "should not be on the site"
        problems.append(f"{key[0].value} {key[1]:%H:%M} {word}")
    absent = sum(len(_file(world, k).articles) for k in want_covered - set(covered))
    absent_mapped = sum(
        a.geo_type == 4 for k in want_covered - set(covered) for a in _file(world, k).articles
    )
    lost = len(want_found - set(found)) + (absent - absent_mapped) + elsewhere_missing
    doubled = (
        sum(n - 1 for n in found.values())
        + len(set(found) - want_found)
        + elsewhere_extra
        + sum(
            (n - 1) * sum(a.geo_type != 4 for a in _file(world, k).articles)
            for k, n in covered.items()
        )
    )
    if set(titled) != want_titled or any(n > 1 for n in titled.values()):
        problems.append(
            f"titles: {len(want_titled - set(titled))} lost, "
            f"{sum(n - 1 for n in titled.values()) + len(set(titled) - want_titled)} doubled"
        )
    cut = None if cold.hourly is None else cold.hourly.cut
    clocks = sorted(f"{s.value} {c and c.stamp}" for s, c in cold.now.streams.items())
    return Site(
        digest=_hash([str(cut), clocks, packed]),
        content=_hash([sorted(json.dumps(row, default=str) for row in rows),
                       sorted(areas.items()), clocks,
                       sorted(f"{s.value} {t}" for s, t in covered.elements())]),
        objects=objects,
        articles=sum(len(file.articles) for file in world.files.values()),
        lost=lost,
        doubled=doubled,
        problems=problems,
    )  # fmt: skip


def _file(world: World, key: Key) -> File:
    return world.files[key]


@dataclass(frozen=True)
class Tables:
    """The ledger when nothing is left to do."""

    digest: str
    files: int
    problems: list[str] = field(default_factory=list[str])


_INTERVALS = """
select stream::text, stamp, url, size, md5, state::text, rows, raw_key, parquet_key,
       aside_at is not null, lease_token is not null,
       case when state in ('gap', 'dead') then last_error end
  from ingest.interval order by stamp, stream
"""
_GAPS = """
select stream::text, first_stamp, last_stamp, intervals, reason
  from ingest.known_gap where first_stamp >= %s order by first_stamp, stream
"""


def read_tables(admin: psycopg.Connection[Any], store: Path, world: World) -> Tables:
    """Every row of tier 1, in order, against the feed and against the store.

    The digest leaves out what says when and how often a thing was tried and not what came of it:
    attempts, next_attempt_at, lease_token, lease_until, seq, listed_at, loaded_at, published_at,
    repair_tries, repaired_at, recorded_at, and the last_error of a file that went through.
    """
    problems: list[str] = []
    rows = admin.execute(_INTERVALS).fetchall()
    gaps = admin.execute(_GAPS, (min(stamp for _, stamp in world.files),)).fetchall()
    known = {(Stream(row[0]), row[1]): row for row in rows}
    for key in sorted(set(world.files) ^ set(known)):
        problems.append(f"{key[0].value} {key[1]:%H:%M} is in only one of feed and ledger")
    for key, row in known.items():
        file = world.files.get(key)
        if file is None:
            continue
        name = f"{key[0].value} {key[1]:%H:%M} ({file.kind.value})"
        if row[5] != file.ends:
            problems.append(f"{name} ended as {row[5]}, not {file.ends}")
        if row[9] or row[10]:
            problems.append(f"{name} is still {'aside' if row[9] else 'under a lease'}")
        if file.ends != "published":
            continue
        if row[6] != len(file.articles):
            problems.append(f"{name} has {row[6]} rows, not {len(file.articles)}")
        if row[7] is None or not (store / row[7]).is_file():
            if file.kind not in LOST_ON_PURPOSE:
                problems.append(f"{name} names a zip that is not in the store")
        elif (store / row[7]).read_bytes() != file.data:
            problems.append(f"{name} names a zip that is not GDELT's")
        facts, display = store / row[8], store / keys.display_key(row[8])
        if not facts.is_file() or not display.is_file():
            problems.append(f"{name} names lake files that are not in the store")
        elif not keys.holds(row[8], facts.read_bytes(), display.read_bytes()):
            problems.append(f"{name} names damaged lake files")
    missing = {key for key, file in world.files.items() if file.ends == "gap"}
    recorded = [(Stream(gap[0]), gap[1]) for gap in gaps]
    if sorted(recorded) != sorted(missing):
        problems.append(f"{len(recorded)} gaps are recorded, not {len(missing)}")
    unfinished = admin.execute(
        "select count(*) from ingest.interval i join ingest.publish_pass p using (seq) "
        "where p.finished_at is null"
    ).fetchone()
    if unfinished is None or unfinished[0]:
        problems.append(f"{unfinished} files belong to a pass that never finished")
    problems += _journal(admin, store)
    return Tables(_hash([rows, gaps]), len(rows), problems)


def _journal(admin: psycopg.Connection[Any], store: Path) -> list[str]:
    """The chain of journals that `now.json` begins must hold every published row, once, under the
    number it was published with. It is what a lost database is rebuilt from."""
    published = {
        (row[0], row[1]): row[2]
        for row in admin.execute(
            "select stream::text, stamp, seq from ingest.interval where state = 'published'"
        )
    }
    held: dict[tuple[str, datetime], int] = {}
    key = read_now((store / "cdn/now.json").read_bytes()).journal
    while key is not None:
        data = store / "cdn" / key
        if not data.is_file():
            return [f"the journal {key} is not in the store"]
        record: dict[str, Any] = json.loads(data.read_bytes())
        for row in record["intervals"]:
            file = (row["stream"], datetime.fromisoformat(row["stamp"]))
            if file in held:
                return [f"{file[0]} {file[1]:%H:%M} is in two journals"]
            held[file] = record["seq"]
        key = record["previous"]
    wrong = sorted(k for k in {*published, *held} if published.get(k) != held.get(k))
    return [f"the journals and the ledger differ on {len(wrong)} files"] if wrong else []


@dataclass(frozen=True)
class Final:
    site: Site
    tables: Tables

    @property
    def problems(self) -> list[str]:
        return [*self.site.problems, *self.tables.problems]
