"""A damaged file is set aside by the publisher and rebuilt by a worker, against a real
PostgreSQL 18. The files are loaded by tier 1 from synthetic zips, so a repair has the same
stored zip to work from as in production. Time is passed in.
"""

import hashlib
import threading
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
import pytest
from gdelt import Stream
from worker import dataplane, recovery, stamps
from worker.dataplane import NOW_KEY, DataPlane, Interval
from worker.feed import FetchError
from worker.ledger import aside, fence, keys, publish, tier1
from worker.ledger.aside import Mended, Step
from worker.ledger.fence import Listing
from worker.ledger.publish import Outcome
from worker.store import MemoryStore

Connection = psycopg.Connection[tuple[Any, ...]]
Row = dict[str, Any]
ReadRow = Callable[[Stream, datetime], Row]
Build = Callable[..., bytes]

HOUR = datetime(2026, 11, 14, 14, 0, tzinfo=UTC)
MINUTE = timedelta(minutes=1)
Q = 15 * MINUTE
EN = Stream.ENGLISH
TR = Stream.TRANSLATED


class World:
    """GDELT as a dict, a store in memory, a clock, one publisher and its memory."""

    def __init__(self, conn: Connection, gkg_file: Build, zipped: Build) -> None:
        self.conn = conn
        self.gkg_file, self.zipped = gkg_file, zipped
        self.files: dict[str, bytes] = {}
        self.downloads: list[str] = []
        self.store = MemoryStore()
        self.plane = self.new_plane()
        self.now = HOUR + 5 * MINUTE

    def new_plane(self) -> DataPlane:
        return DataPlane(dataplane.lake_reader(self.store.get))

    def fetch(self, url: str) -> bytes:
        self.downloads.append(url)
        if url not in self.files:
            raise FetchError("HTTP 404")
        return self.files[url]

    def clock(self) -> datetime:
        return self.now

    def load(self, *files: tuple[Stream, datetime]) -> None:
        """List the files and let tier 1 load them."""
        for stream, stamp in files:
            url = stamps.file_url(stream, stamp)
            data = self.files[url] = self.zipped(self.gkg_file(stream, stamp, 6))
            md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
            listing = Listing(stream, stamp, url, len(data), md5)
            assert fence.enlist(self.conn, [listing], now=self.now) == 1
        for _ in files:
            for _ in tier1.walk(self.conn, self.store, self.fetch, clock=self.clock):
                pass
        self.downloads.clear()

    def pass_(self) -> publish.Result:
        steps = publish.run_pass(self.conn, self.store, self.plane, clock=self.clock)
        while True:
            try:
                next(steps)
            except StopIteration as done:
                return done.value

    def mend(self) -> Mended:
        steps = aside.mend(self.conn, self.store, self.fetch, clock=self.clock)
        while True:
            try:
                next(steps)
            except StopIteration as done:
                return done.value

    def shown(self) -> set[tuple[Stream, datetime]]:
        return set(dataplane.cold_start(self.store.get).intervals)


@pytest.fixture
def world(conn: Connection, gkg_file: Build, zipped: Build) -> World:
    return World(conn, gkg_file, zipped)


def lose_facts(store: MemoryStore, facts_key: str) -> None:
    del store.objects[facts_key]


def lose_display(store: MemoryStore, facts_key: str) -> None:
    del store.objects[keys.display_key(facts_key)]


def cut_short(store: MemoryStore, facts_key: str) -> None:
    store.objects[facts_key] = store.objects[facts_key][:-20]


def empty_display(store: MemoryStore, facts_key: str) -> None:
    store.objects[keys.display_key(facts_key)] = b""


DAMAGE = [lose_facts, lose_display, cut_short, empty_display]
Harm = Callable[[MemoryStore, str], None]


@pytest.mark.parametrize("harm", DAMAGE)
def test_a_damaged_new_file_is_left_out_rebuilt_and_published_once(
    world: World, row: ReadRow, harm: Harm
) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    harm(world.store, row(TR, HOUR)["parquet_key"])

    assert world.pass_().outcome is Outcome.SET_ASIDE
    left_out = row(TR, HOUR)
    assert (left_out["state"], left_out["aside_at"]) == ("loaded", world.now)
    assert (
        left_out["aside_reason"].startswith("the lake files")
        or "missing" in (left_out["aside_reason"])
    )
    assert world.pass_().outcome is Outcome.PUBLISHED
    assert world.shown() == {(EN, HOUR)}
    assert world.pass_().outcome is Outcome.IDLE, "the damaged file is not tried again"

    assert world.mend() is Mended.RESTORED
    assert world.downloads == [], "the stored zip was enough"
    repaired = row(TR, HOUR)
    lost = harm in (lose_facts, lose_display)
    assert (repaired["parquet_key"] == left_out["parquet_key"]) == lost, "no object is replaced"
    assert (repaired["aside_at"], repaired["aside_reason"]) == (None, None)
    assert (repaired["lease_token"], repaired["repaired_at"]) == (None, world.now)

    result = world.pass_()
    assert [(i.stream, i.stamp) for i in result.published] == [(TR, HOUR)]
    assert world.shown() == {(EN, HOUR), (TR, HOUR)}
    assert row(EN, HOUR)["seq"] < row(TR, HOUR)["seq"]


@pytest.mark.parametrize("harm", DAMAGE)
def test_a_published_file_found_damaged_after_a_restart_goes_and_comes_back(
    world: World, row: ReadRow, harm: Harm
) -> None:
    files = [(s, HOUR + n * Q) for n in range(2) for s in Stream]
    world.now = HOUR + 20 * MINUTE
    world.load(*files)
    assert world.pass_().outcome is Outcome.PUBLISHED
    before = row(EN, HOUR)
    points = dataplane.cold_start(world.store.get).points
    harm(world.store, before["parquet_key"])
    assert world.pass_().outcome is Outcome.IDLE, "a running publisher does not need the file"

    world.plane = world.new_plane()  # a restart
    assert world.pass_().outcome is Outcome.SET_ASIDE
    assert world.shown() == set(files), "the old pointer stays until a pass replaces it"
    assert world.pass_().outcome is Outcome.PUBLISHED
    assert world.shown() == {*files} - {(EN, HOUR)}
    aside_row = row(EN, HOUR)
    assert (aside_row["state"], aside_row["seq"]) == ("published", before["seq"])

    assert world.mend() is Mended.RESTORED
    result = world.pass_()  # it is due although nothing is newly loaded
    assert (result.outcome, result.published) == (Outcome.PUBLISHED, ())
    assert world.shown() == set(files)
    after = row(EN, HOUR)
    assert (after["seq"], after["published_at"]) == (before["seq"], before["published_at"])
    again = dataplane.cold_start(world.store.get).points
    assert again == points, "it is back under the objects it was first published as"
    assert world.pass_().outcome is Outcome.IDLE


def test_a_store_that_cannot_be_reached_sets_nothing_aside(world: World, row: ReadRow) -> None:
    world.load((EN, HOUR), (TR, HOUR))

    def down(key: str) -> bytes | None:
        raise OSError("the store is out of reach")

    world.plane = DataPlane(dataplane.lake_reader(down))
    with pytest.raises(OSError, match="out of reach"):
        world.pass_()
    assert row(EN, HOUR)["aside_at"] is None and row(TR, HOUR)["aside_at"] is None


def damage_and_set_aside(world: World, row: ReadRow, *files: tuple[Stream, datetime]) -> None:
    for file in files:
        lose_facts(world.store, row(*file)["parquet_key"])
    for _ in files:
        assert world.pass_().outcome is Outcome.SET_ASIDE


def test_past_the_limit_the_pass_fails_instead_of_hiding_more_news(
    world: World, row: ReadRow, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(publish, "ASIDE_LIMIT", 2)
    files = [(EN, HOUR), (TR, HOUR), (EN, HOUR - Q), (TR, HOUR - Q)]
    world.load(*files)
    for file in files:
        lose_facts(world.store, row(*file)["parquet_key"])
    assert [world.pass_().outcome for _ in range(2)] == [Outcome.SET_ASIDE] * 2
    with pytest.raises(publish.TooManyAside):
        world.pass_()
    assert sum(row(*file)["aside_at"] is not None for file in files) == 2
    # Those that have left the public window no longer count.
    world.now += timedelta(hours=27)
    waiting = publish.ready(world.conn, now=world.now)[0]
    seq = publish.take_seq(world.conn)
    assert publish.set_aside(world.conn, seq, waiting, "damaged", now=world.now)


def test_a_pass_that_was_overtaken_sets_nothing_aside(world: World, row: ReadRow) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    found = row(TR, HOUR)
    interval = Interval(TR, HOUR, found["parquet_key"], found["listed_at"])
    seq = publish.take_seq(world.conn)
    publish.take_seq(world.conn)
    assert not publish.set_aside(world.conn, seq, interval, "damaged", now=world.now)
    assert row(TR, HOUR) == found
    # Nor does the newest pass, if the row names other lake files by now.
    seq = publish.take_seq(world.conn)
    old = Interval(TR, HOUR, "lake/facts/gkg/v1/x.parquet", found["listed_at"])
    assert not publish.set_aside(world.conn, seq, old, "damaged", now=world.now)
    assert row(TR, HOUR) == found


def test_setting_a_file_aside_waits_for_its_turn(
    connect: Callable[[], Connection], world: World, row: ReadRow
) -> None:
    """It checks that its pass is the newest, and how many files are aside. While another session
    takes a number or sets a file aside, both answers can change."""
    world.load((EN, HOUR), (TR, HOUR))
    found = row(TR, HOUR)
    interval = Interval(TR, HOUR, found["parquet_key"], found["listed_at"])
    setting, other = connect(), connect()
    seq = publish.take_seq(setting)
    results: list[bool] = []
    with other.transaction():
        other.execute("select pg_advisory_xact_lock(%s)", (publish.SERIAL,))
        thread = threading.Thread(
            target=lambda: results.append(
                publish.set_aside(setting, seq, interval, "damaged", now=world.now)
            )
        )
        thread.start()
        thread.join(timeout=1.0)
        waited = thread.is_alive()
        other.execute(
            "insert into ingest.publish_pass (seq) select max(seq) + 1 from ingest.publish_pass"
        )
    thread.join(timeout=10.0)
    assert waited and results == [False]
    assert row(TR, HOUR) == found


# --- The repair ----------------------------------------------------------------------------


def test_with_nothing_aside_there_is_nothing_to_repair(world: World) -> None:
    world.load((EN, HOUR))
    assert world.mend() is Mended.IDLE


@pytest.mark.parametrize("zip_bytes", [None, b"not the zip that was listed"])
def test_without_a_good_stored_zip_the_file_is_fetched_again(
    world: World, row: ReadRow, zip_bytes: bytes | None
) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))
    raw_key = row(TR, HOUR)["raw_key"]
    if zip_bytes is None:
        del world.store.objects[raw_key]
    else:
        world.store.objects[raw_key] = zip_bytes
    assert world.mend() is Mended.RESTORED
    assert world.downloads == [stamps.file_url(TR, HOUR)]
    assert row(TR, HOUR)["aside_at"] is None


def test_a_repair_that_fails_waits_longer_each_time_and_never_gives_up(
    world: World, row: ReadRow
) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))
    del world.store.objects[row(TR, HOUR)["raw_key"]]
    served = world.files.pop(stamps.file_url(TR, HOUR))
    waits: list[timedelta] = []
    for _ in range(14):
        assert world.mend() is Mended.PUT_OFF
        found = row(TR, HOUR)
        waits.append(found["next_attempt_at"] - world.now)
        assert found["aside_at"] is not None and "HTTP 404" in found["aside_reason"]
        assert world.mend() is Mended.IDLE, "not before the wait is over"
        world.now = found["next_attempt_at"]
    assert waits[:3] == [timedelta(seconds=30), MINUTE, 2 * MINUTE]
    assert waits == sorted(waits) and waits[-1] == timedelta(hours=6)
    world.files[stamps.file_url(TR, HOUR)] = served
    assert world.mend() is Mended.RESTORED


def test_a_file_damaged_again_starts_its_waits_afresh(world: World, row: ReadRow) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    url = stamps.file_url(TR, HOUR)
    for _ in range(2):
        damage_and_set_aside(world, row, (TR, HOUR))
        world.store.objects.pop(row(TR, HOUR)["raw_key"], None)
        served = world.files.pop(url)
        waits: list[timedelta] = []
        for _ in range(3):
            assert world.mend() is Mended.PUT_OFF
            waits.append(row(TR, HOUR)["next_attempt_at"] - world.now)
            world.now += waits[-1]
        assert waits == [timedelta(seconds=30), MINUTE, 2 * MINUTE]
        world.files[url] = served
        assert world.mend() is Mended.RESTORED


def test_a_store_that_loses_the_rebuilt_file_does_not_bring_it_back(
    world: World, row: ReadRow, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))

    def lost(key: str, data: bytes) -> None:
        return None

    monkeypatch.setattr(world.store, "put", lost)
    assert world.mend() is Mended.PUT_OFF
    assert row(TR, HOUR)["aside_reason"] == "rebuilt, but a lake file is missing"


def test_a_file_damaged_twice_is_rebuilt_twice_and_no_object_is_replaced(
    world: World, row: ReadRow
) -> None:
    """The store refuses other bytes under a name it has. Each repair needs a name of its own."""
    world.load((EN, HOUR), (TR, HOUR))
    names: list[str] = []
    for _ in range(3):
        names.append(row(TR, HOUR)["parquet_key"])
        cut_short(world.store, names[-1])
        world.plane = world.new_plane()
        assert world.pass_().outcome is Outcome.SET_ASIDE
        damaged = {name: world.store.objects[name] for name in names}
        assert world.mend() is Mended.RESTORED
        assert {name: world.store.objects[name] for name in names} == damaged
        assert world.pass_().outcome is Outcome.PUBLISHED
        assert world.shown() == {(EN, HOUR), (TR, HOUR)}
    assert len({*names, row(TR, HOUR)["parquet_key"]}) == 4


def test_a_repaired_file_is_repaired_again_after_the_database_was_lost(
    world: World, row: ReadRow, admin: Connection
) -> None:
    """The journal was written before the repair, so it brings back the damaged name. The good copy
    is still in the store."""
    world.load((EN, HOUR), (TR, HOUR))
    assert world.pass_().outcome is Outcome.PUBLISHED
    damaged = row(TR, HOUR)["parquet_key"]
    cut_short(world.store, damaged)
    world.plane = world.new_plane()
    assert world.pass_().outcome is Outcome.SET_ASIDE
    assert world.mend() is Mended.RESTORED
    repaired = row(TR, HOUR)["parquet_key"]
    assert world.pass_().outcome is Outcome.PUBLISHED
    lake = {key for key in world.store.objects if key.startswith("lake/")}

    admin.execute("truncate ingest.interval, ingest.publish_pass")
    recovery.recover(world.conn, world.store, None, Path("unused"))
    assert row(TR, HOUR)["parquet_key"] == damaged
    world.plane = world.new_plane()
    assert world.pass_().outcome is Outcome.SET_ASIDE
    assert world.mend() is Mended.RESTORED
    assert row(TR, HOUR)["parquet_key"] == repaired
    assert {key for key in world.store.objects if key.startswith("lake/")} == lake
    assert world.pass_().outcome is Outcome.PUBLISHED
    assert world.shown() == {(EN, HOUR), (TR, HOUR)}


def test_a_repair_that_died_between_its_two_writes_is_finished_under_the_same_name(
    world: World, row: ReadRow
) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    cut_short(world.store, row(TR, HOUR)["parquet_key"])
    assert world.pass_().outcome is Outcome.SET_ASIDE
    first = aside.mend(world.conn, world.store, world.fetch, clock=world.clock)
    while next(first) is not Step.STORED:
        pass
    first.close()
    before = set(world.store.objects)
    world.now += 6 * MINUTE
    assert world.mend() is Mended.RESTORED
    assert set(world.store.objects) - before == {row(TR, HOUR)["parquet_key"]}


def test_a_file_damaged_while_it_is_repaired_is_repaired_after_the_lease(
    world: World, row: ReadRow
) -> None:
    """Found by the property test: the damage comes after the repair chose the name."""
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))
    name = row(TR, HOUR)["parquet_key"]
    first = aside.mend(world.conn, world.store, world.fetch, clock=world.clock)
    while next(first) is not Step.STORED:
        pass
    world.store.objects[name] = b"short"
    with pytest.raises(ValueError, match="different bytes"):
        next(first)
    assert world.mend() is Mended.IDLE, "its lease still holds the row"
    world.now += 6 * MINUTE
    assert world.mend() is Mended.RESTORED
    assert row(TR, HOUR)["parquet_key"] != name and world.store.objects[name] == b"short"
    assert world.pass_().outcome is Outcome.PUBLISHED
    assert world.shown() == {(EN, HOUR), (TR, HOUR)}


def test_a_store_full_of_damaged_names_puts_the_repair_off(
    world: World, row: ReadRow, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))

    def damaged(key: str) -> bytes | None:
        return b"" if key.startswith("lake/") else None

    monkeypatch.setattr(world.store, "get", damaged)
    assert world.mend() is Mended.PUT_OFF
    assert row(TR, HOUR)["aside_reason"] == "every name for the rebuilt files holds a damaged file"


def test_a_repair_that_outlived_its_lease_changes_nothing(world: World, row: ReadRow) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))
    slow = aside.mend(world.conn, world.store, world.fetch, clock=world.clock)
    while next(slow) is not Step.COMMIT:
        pass
    assert world.mend() is Mended.IDLE, "one repair at a time"
    world.now += 6 * MINUTE
    second = aside.lease(world.conn, now=world.now)
    assert second is not None and second.tries == 2
    held = row(TR, HOUR)
    with pytest.raises(StopIteration) as done:
        next(slow)
    assert done.value.value is Mended.FENCED
    assert row(TR, HOUR) == held
    stale = replace(second, token=UUID(int=0))
    assert not aside.put_off(world.conn, stale, "x", now=world.now)
    assert row(TR, HOUR) == held


def test_tier_1_and_the_repair_never_lease_each_others_rows(world: World, row: ReadRow) -> None:
    world.load((EN, HOUR), (TR, HOUR))
    damage_and_set_aside(world, row, (TR, HOUR))
    assert fence.lease(world.conn, now=world.now) is None
    url = stamps.file_url(EN, HOUR + Q)
    fence.enlist(world.conn, [Listing(EN, HOUR + Q, url, 1, "x")], now=world.now)
    held = aside.lease(world.conn, now=world.now)
    assert held is not None and (held.stream, held.stamp) == (TR, HOUR)
    assert aside.lease(world.conn, now=world.now) is None
    assert NOW_KEY not in world.store.objects
