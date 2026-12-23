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
  of its name.

**At the end** `Final` is read twice: the site's files when the day has settled, and the tables when
the last gap is recorded. Two runs over the same feed must give the same digests, and each must
agree with what the feed says should be there, article by article.
"""

import hashlib
import json
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import psycopg
from gdelt import Stream
from worker import shards
from worker.dataplane import cold_start
from worker.ledger import keys
from worker.manifest import read_hour_manifest, read_now, read_pass_manifest, read_title_index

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
    covered: Counter[Key] = Counter()
    elsewhere_missing = elsewhere_extra = objects = 0
    hours = [] if cold.hourly is None else list(cold.hourly.hours)
    if cold.manifest.open:
        problems.append("the pass manifest still holds units of the old layout")
    for hour in hours:
        points = get(f"cdn/{hour.points.ref.key}")
        index_bytes = get(f"cdn/{hour.titles.key}")
        assert points is not None and index_bytes is not None
        _, index = read_title_index(index_bytes)
        files = [key for stream, stamps in hour.stamps.items() for key in
                 ((stream, stamp) for stamp in stamps)]  # fmt: skip
        covered.update(files)
        packed.append([hour.json(), hashlib.sha256(points).hexdigest(),
                       hashlib.sha256(index_bytes).hexdigest()])  # fmt: skip
        objects += 2
        for point in shards.read_points(points, hour.points.points):
            found[point.iv, point.key] += 1
            rows.append(list(point))
        areas = shards.read_areas(points, hour.points.areas)
        counted = sum(area.n for area in areas)
        expected = sum(
            article.geo_type != 4 for key in files for article in _file(world, key).articles
        )
        elsewhere_missing += max(0, expected - counted)
        elsewhere_extra += max(0, counted - expected)
        refs = {ref.key for ref in index.cells.values()}
        if index.country is not None:
            refs.add(index.country.key)
        for ref in sorted(refs):
            data = get(f"cdn/{ref}")
            assert data is not None
            objects += 1
            packed.append([ref, hashlib.sha256(data).hexdigest()])
            for title in shards.read_titles(data):
                titled[title.iv, title.key] += 1
                rows.append([title.iv, title.key, title.title, title.url, title.outlet, title.kind])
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
    return Site(
        digest=_hash([str(cut), packed]),
        content=_hash([sorted(json.dumps(row, default=str) for row in rows),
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
