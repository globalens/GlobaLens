"""The publisher against a real PostgreSQL 18: the lock, the pass number, the ready rule, the
order of the PUTs, and the commit that names the pass.

Rows are put into the ledger as `loaded` by the superuser, with lake files built from synthetic
GKG files (`.example` outlets and links) in an in-memory store. Time is passed in.
"""

import json
import threading
import time
from collections.abc import Callable, Generator, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import psycopg
import pytest
from gdelt import Stream, parse_gkg
from psycopg.rows import dict_row
from worker import dataplane, freshness, lake, manifest, publisher
from worker.dataplane import NOW_KEY, DataPlane, Interval, Plan, Put
from worker.ledger import keys, publish
from worker.ledger.publish import Outcome, Point
from worker.store import ConditionalWrite, MemoryStore

Connection = psycopg.Connection[tuple[Any, ...]]
Row = dict[str, Any]
ReadRow = Callable[[Stream, datetime], Row]
Build = Callable[..., bytes]

HOUR = datetime(2026, 11, 14, 14, 0, tzinfo=UTC)
Q = timedelta(minutes=15)
MINUTE = timedelta(minutes=1)
EN = Stream.ENGLISH
TR = Stream.TRANSLATED


class RecordingStore(MemoryStore):
    """Remembers the order of the PUTs, and what was in the store at each one."""

    def __init__(self) -> None:
        super().__init__()
        self.puts: list[str] = []

    def put(self, key: str, data: bytes) -> None:
        self.puts.append(key)
        super().put(key, data)


class World:
    """A store with lake files in it, a clock, and a way to put loaded rows in the ledger."""

    def __init__(self, admin: Connection, gkg_file: Build) -> None:
        self.admin = admin
        self.gkg_file = gkg_file
        self.store = RecordingStore()
        self.now = HOUR

    def clock(self) -> datetime:
        return self.now

    def load(
        self, stream: Stream, stamp: datetime, *, at: datetime | None = None, rows: int = 6
    ) -> Interval:
        """A row in state `loaded`, its lake files in the store, loaded at `at` (default now)."""
        parsed = parse_gkg(self.gkg_file(stream, stamp, rows))
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = keys.lake_keys(stream, stamp, facts, display)
        self.store.objects[facts_key] = facts  # not a PUT the publisher made
        self.store.objects[display_key] = display
        listed_at = stamp - timedelta(minutes=9)
        self.admin.execute(
            """
            insert into ingest.interval
              (stream, stamp, url, size, md5, state, listed_at, loaded_at, parquet_key, rows)
            values (%s::ingest.stream, %s, %s, 1, 'x', 'loaded', %s, %s, %s, %s)
            """,
            (stream.value, stamp, f"https://gdelt.test/{stream.value}/{stamp:%H%M}", listed_at,
             at or self.now, facts_key, rows),
        )  # fmt: skip
        return Interval(stream, stamp, facts_key, listed_at)

    def set_state(self, stream: Stream, stamp: datetime, state: str) -> None:
        self.admin.execute(
            "insert into ingest.interval (stream, stamp, url, state, listed_at)"
            " values (%s::ingest.stream, %s, 'https://gdelt.test/x', %s::ingest.state, %s)",
            (stream.value, stamp, state, stamp),
        )

    def passes(self) -> list[Row]:
        with self.admin.cursor(row_factory=dict_row) as cursor:
            cursor.execute("select * from ingest.publish_pass order by seq")
            return cursor.fetchall()

    def plane(self) -> DataPlane:
        return DataPlane(dataplane.lake_reader(self.store.get))

    def run(self, conn: Connection, plane: DataPlane | None = None) -> publish.Result:
        steps = publish.run_pass(conn, self.store, plane or self.plane(), clock=self.clock)
        while True:
            try:
                next(steps)
            except StopIteration as done:
                result: publish.Result = done.value
                return result


@pytest.fixture(autouse=True)
def no_passes(admin: Connection) -> None:
    """Every test starts with no pass. Only the superuser may empty the table."""
    admin.execute("truncate ingest.publish_pass")


@pytest.fixture
def world(admin: Connection, gkg_file: Build) -> World:
    return World(admin, gkg_file)


def step_to(steps: Any, point: Point) -> publish.At:
    while True:
        at: publish.At = next(steps)
        if at.point is point:
            return at


# --- The lock ------------------------------------------------------------------------------


def close_and_wait(conn: Connection, admin: Connection) -> None:
    """Close a connection and wait until the server has ended its backend: only then are its
    session's locks released."""
    pid = conn.info.backend_pid
    conn.close()
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        row = admin.execute("select count(*) from pg_stat_activity where pid = %s", (pid,))
        found = row.fetchone()
        if found is not None and found[0] == 0:
            return
        time.sleep(0.01)
    raise AssertionError(f"backend {pid} did not end")


def test_a_second_publisher_does_not_get_the_lock(
    connect: Callable[[], Connection], admin: Connection
) -> None:
    first, second = connect(), connect()
    assert publish.lock(first)
    assert not publish.lock(second)
    assert publish.lock(first)  # the holder may ask again; it still holds it
    close_and_wait(first, admin)  # a publisher that dies gives the lock back with its connection
    assert publish.lock(second)
    third = connect()
    assert not publish.lock(third)
    publish.unlock(second)
    publish.unlock(second)
    assert publish.lock(third)


# --- The pass number -----------------------------------------------------------------------


def test_a_burned_seq_is_never_taken_again(conn: Connection, world: World) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    steps = publish.run_pass(conn, world.store, world.plane(), clock=world.clock)
    assert step_to(steps, Point.NUMBERED).seq == 1
    steps.close()  # the pass dies with number 1 taken
    assert publish.take_seq(conn) == 2
    assert publish.take_seq(conn) == 3
    result = world.run(conn)
    assert result.outcome is Outcome.PUBLISHED and result.seq == 4
    seqs = [(p["seq"], p["finished_at"] is not None) for p in world.passes()]
    assert seqs == [(1, False), (2, False), (3, False), (4, True)]


def test_two_connections_never_take_the_same_number(connect: Callable[[], Connection]) -> None:
    a, b = connect(), connect()
    taken = [publish.take_seq(a), publish.take_seq(b), publish.take_seq(a), publish.take_seq(b)]
    assert taken == [1, 2, 3, 4]


def test_no_number_is_taken_while_a_commit_is_checking(
    connect: Callable[[], Connection],
) -> None:
    """A commit holds SERIAL for its transaction, so its check that its number is the largest
    cannot race a number being taken."""
    committing, taker = connect(), connect()
    taken: list[int] = []
    with committing.transaction():
        committing.execute("select pg_advisory_xact_lock(%s)", (publish.SERIAL,))
        thread = threading.Thread(target=lambda: taken.append(publish.take_seq(taker)))
        thread.start()
        thread.join(timeout=1.0)
        assert thread.is_alive() and taken == []  # waiting for the commit's transaction
    thread.join(timeout=10.0)
    assert taken == [1]


def test_the_fence_holds_on_a_connection_whose_default_is_repeatable_read(
    connect: Callable[[], Connection], world: World, row: ReadRow
) -> None:
    """A commit waits for SERIAL while another session takes the next number. Its checks must
    see that number: they would not if the commit's transaction ran at REPEATABLE READ, with its
    snapshot taken before the wait. The commit states READ COMMITTED itself."""
    interval = world.load(EN, HOUR)
    committing, taker = connect(), connect()
    committing.execute("set default_transaction_isolation = 'repeatable read'")
    seq = publish.take_seq(committing)
    results: list[bool] = []
    with taker.transaction():
        taker.execute("select pg_advisory_xact_lock(%s)", (publish.SERIAL,))
        thread = threading.Thread(
            target=lambda: results.append(
                publish.commit(committing, seq, [interval], "cdn/live/m.json", {})
            )
        )
        thread.start()
        thread.join(timeout=1.0)
        assert thread.is_alive()  # the commit waits for SERIAL
        taker.execute(
            "insert into ingest.publish_pass (seq) select max(seq) + 1 from ingest.publish_pass"
        )
    thread.join(timeout=10.0)
    assert results == [False]  # it saw the later number
    assert row(EN, HOUR)["state"] == "loaded"


def test_with_nothing_due_a_pass_takes_no_number(conn: Connection, world: World) -> None:
    assert world.run(conn).outcome is Outcome.IDLE
    world.load(EN, HOUR)  # alone, and loaded just now: not ready for 15 minutes
    assert world.run(conn).outcome is Outcome.IDLE
    assert world.passes() == []


# --- The ready rule ------------------------------------------------------------------------


def stamps_ready(conn: Connection, world: World) -> list[tuple[Stream, datetime]]:
    return [(i.stream, i.stamp) for i in publish.ready(conn, now=world.now)]


def test_a_stamp_is_ready_when_both_streams_are_loaded(conn: Connection, world: World) -> None:
    world.load(EN, HOUR)
    assert stamps_ready(conn, world) == []
    world.load(TR, HOUR)
    assert stamps_ready(conn, world) == [(EN, HOUR), (TR, HOUR)]


def test_a_lone_stream_is_ready_15_minutes_after_it_loaded(conn: Connection, world: World) -> None:
    world.load(EN, HOUR, at=HOUR)
    world.set_state(TR, HOUR, "verified")  # still on its way
    world.now = HOUR + 15 * MINUTE - timedelta(seconds=1)
    assert stamps_ready(conn, world) == []
    world.now = HOUR + 15 * MINUTE
    assert stamps_ready(conn, world) == [(EN, HOUR)]
    assert publish.READY_WAIT == 15 * MINUTE


def test_a_stream_whose_partner_has_finished_another_way_is_ready_at_once(
    conn: Connection, world: World
) -> None:
    for n, partner in enumerate(["gap", "dead", "published"]):
        stamp = HOUR + n * Q
        world.load(EN, stamp)
        world.set_state(TR, stamp, partner)
    assert stamps_ready(conn, world) == [(EN, HOUR + n * Q) for n in range(3)]


def test_published_and_unfinished_rows_are_never_ready(conn: Connection, world: World) -> None:
    states = ["listed", "fetched", "verified", "published", "gap", "dead"]
    for n, state in enumerate(states):
        world.set_state(EN, HOUR + n * Q, state)
        world.set_state(TR, HOUR + n * Q, state)
    world.now = HOUR + timedelta(days=1)
    assert stamps_ready(conn, world) == []


# --- A whole pass --------------------------------------------------------------------------


def test_now_json_is_the_last_put_and_what_it_names_is_already_there(
    conn: Connection, world: World
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    result = world.run(conn)
    assert result.outcome is Outcome.PUBLISHED
    assert world.store.puts[-1] == NOW_KEY
    assert world.store.puts.count(NOW_KEY) == 1
    assert all(dataplane.is_content_key(k, world.store.objects[k]) for k in world.store.puts[:-1])
    cold = dataplane.cold_start(world.store.get)  # raises if anything named is missing
    assert cold.intervals == {(EN, HOUR), (TR, HOUR)}
    assert cold.now.seq == result.seq == 1


def test_a_pass_marks_its_intervals_published_with_its_seq(
    conn: Connection, world: World, row: ReadRow
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    world.run(conn)
    for stream in Stream:
        found = row(stream, HOUR)
        assert (found["state"], found["seq"], found["published_at"]) == ("published", 1, world.now)
        assert found["lease_token"] is None


def test_a_pass_records_its_manifest_and_its_writes(conn: Connection, world: World) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    result = world.run(conn)
    assert result.plan is not None
    (record,) = world.passes()
    assert record["manifest_key"] == result.plan.manifest_key
    assert record["started_at"] == record["finished_at"] == world.now
    objects = record["objects"]
    puts = objects["puts"]
    assert objects["heads"] == len(result.plan.kinds) and objects["skipped"] == 0
    assert sum(kind["n"] for kind in puts.values()) == len(world.store.puts)
    assert puts["now"]["n"] == 1 and puts["manifest"]["n"] == 1 and puts["points"]["n"] == 1
    assert puts["now"]["bytes"] == len(world.store.objects[NOW_KEY])
    sizes = sum(len(world.store.objects[k]) for k in set(world.store.puts))
    assert sum(kind["bytes"] for kind in puts.values()) == sizes


def test_a_crash_between_now_json_and_the_commit_is_published_again_under_the_next_seq(
    conn: Connection, world: World, row: ReadRow
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    steps = publish.run_pass(conn, world.store, world.plane(), clock=world.clock)
    step_to(steps, Point.COMMIT)  # now.json is written
    steps.close()  # and the publisher dies before its commit
    crashed = manifest.read_now(world.store.objects[NOW_KEY])
    shard_keys = {k for k in world.store.puts if k.endswith(".arrow")}
    assert crashed.seq == 1 and shard_keys
    assert row(EN, HOUR)["state"] == "loaded"

    world.now += MINUTE
    world.store.puts.clear()
    result = world.run(conn)  # a new publisher, with nothing in memory
    assert result.outcome is Outcome.PUBLISHED and result.seq == 2
    assert {(i.stream, i.stamp) for i in result.published} == {(EN, HOUR), (TR, HOUR)}
    assert row(EN, HOUR)["seq"] == row(TR, HOUR)["seq"] == 2
    again = dataplane.cold_start(world.store.get)
    assert again.hourly is not None
    unit = again.hourly.hours[0]
    _, titles = manifest.read_title_index(world.store.objects["cdn/" + unit.titles.key])
    named = {"cdn/" + unit.points.ref.key} | {"cdn/" + ref.key for ref in titles.cells.values()}
    assert named <= shard_keys  # the same shard keys
    # Nothing that was already there was written again: only the manifest, journal and now.json.
    assert result.plan is not None
    journal = f"cdn/{again.now.journal}"
    assert world.store.puts == [result.plan.manifest_key, journal, NOW_KEY]
    assert [(p["seq"], p["finished_at"] is not None) for p in world.passes()] == [
        (1, False),
        (2, True),
    ]


def test_a_crash_before_now_json_leaves_the_old_one(conn: Connection, world: World) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    assert world.run(conn).outcome is Outcome.PUBLISHED
    first = world.store.objects[NOW_KEY]
    world.load(EN, HOUR + Q)
    world.load(TR, HOUR + Q)
    world.now = HOUR + Q + 8 * MINUTE
    steps = publish.run_pass(conn, world.store, world.plane(), clock=world.clock)
    step_to(steps, Point.WRITTEN)
    steps.close()
    assert world.store.objects[NOW_KEY] == first
    assert dataplane.cold_start(world.store.get).intervals == {(EN, HOUR), (TR, HOUR)}


# --- The fence -----------------------------------------------------------------------------


def test_a_commit_from_a_pass_that_is_no_longer_the_newest_changes_nothing(
    conn: Connection, world: World, row: ReadRow
) -> None:
    interval = world.load(EN, HOUR)
    old = publish.take_seq(conn)
    publish.take_seq(conn)
    assert not publish.is_newest(conn, old)
    assert not publish.commit(conn, old, [interval], "cdn/live/m.json", {})
    assert row(EN, HOUR)["state"] == "loaded" and row(EN, HOUR)["seq"] is None
    assert all(p["finished_at"] is None for p in world.passes())


def test_a_commit_naming_a_row_that_is_not_loaded_changes_nothing(
    conn: Connection, world: World, row: ReadRow
) -> None:
    good = world.load(EN, HOUR)
    world.set_state(TR, HOUR, "verified")
    stale = Interval(TR, HOUR, "lake/facts/gkg/v1/x.parquet", HOUR)
    seq = publish.take_seq(conn)
    assert not publish.commit(conn, seq, [good, stale], "cdn/live/m.json", {})
    assert row(EN, HOUR)["state"] == "loaded"  # rolled back with the rest
    assert world.passes()[0]["finished_at"] is None
    assert publish.commit(conn, seq, [good], "cdn/live/m.json", {"puts": {}})
    assert row(EN, HOUR)["state"] == "published"
    assert not publish.commit(conn, seq, [good], "cdn/live/m.json", {})  # not twice


def test_a_pass_that_is_overtaken_writes_no_now_json(conn: Connection, world: World) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    steps = publish.run_pass(conn, world.store, world.plane(), clock=world.clock)
    step_to(steps, Point.WRITTEN)
    publish.take_seq(conn)  # another pass takes a number
    with pytest.raises(StopIteration) as done:
        next(steps)
    assert done.value.value.outcome is Outcome.FENCED
    assert NOW_KEY not in world.store.objects


def test_a_pass_overtaken_after_now_json_does_not_commit(
    conn: Connection, world: World, row: ReadRow
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    steps = publish.run_pass(conn, world.store, world.plane(), clock=world.clock)
    step_to(steps, Point.COMMIT)
    publish.take_seq(conn)
    with pytest.raises(StopIteration) as done:
        next(steps)
    assert done.value.value.outcome is Outcome.FENCED
    assert row(EN, HOUR)["state"] == "loaded"


class LandsLate(RecordingStore):
    """Hold the conditional request before its atomic comparison at the store."""

    def __init__(self) -> None:
        super().__init__()
        self.meanwhile: Callable[[], None] | None = None

    def put_pointer_if(self, data: bytes, etag: str | None) -> ConditionalWrite:
        if self.meanwhile is not None:
            meanwhile, self.meanwhile = self.meanwhile, None
            meanwhile()
        return super().put_pointer_if(data, etag)


def test_delayed_pointer_cannot_rewind_a_newer_pass(
    connect: Callable[[], Connection], world: World, row: ReadRow
) -> None:
    store = LandsLate()
    store.objects = world.store.objects
    world.store = store
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE
    stalled, newer = connect(), connect()

    def newer_pass() -> None:
        world.load(EN, HOUR + Q)
        world.load(TR, HOUR + Q)
        assert world.run(newer).outcome is Outcome.PUBLISHED

    store.meanwhile = newer_pass
    result = world.run(stalled)
    assert result.outcome is Outcome.FENCED and result.seq == 1
    assert result.writes is not None and result.writes.json()["puts"]["now"]["n"] == 1
    assert row(EN, HOUR)["seq"] == row(EN, HOUR + Q)["seq"] == 2
    cold = dataplane.cold_start(store.get)
    assert cold.now.seq == 2
    assert cold.intervals == {(s, HOUR + n * Q) for s in Stream for n in range(2)}


def test_exposed_unfinished_predecessor_can_win_the_race_before_newest_pass_retries(
    connect: Callable[[], Connection], world: World
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    old = publish.run_pass(connect(), world.store, world.plane(), clock=world.clock)
    step_to(old, Point.CHECKED)
    newer = publish.run_pass(connect(), world.store, world.plane(), clock=world.clock)
    step_to(newer, Point.CHECKED)
    assert next(old).point is Point.COMMIT
    old.close()  # seq 1 reached readers without marking either row published
    with pytest.raises(StopIteration) as done:
        while True:
            next(newer)
    result: publish.Result = done.value.value
    assert result.outcome is Outcome.PUBLISHED and result.seq == 2
    assert result.writes is not None and result.writes.json()["puts"]["now"]["n"] == 2
    assert dataplane.cold_start(world.store.get).now.seq == 2


def test_committed_pointer_with_lost_response_is_acknowledged_without_overwrite(
    conn: Connection, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    compare = world.store.put_pointer_if

    def lost(data: bytes, etag: str | None) -> ConditionalWrite:
        assert compare(data, etag).applied
        # The server stored the first request. An SDK retransmission with the same
        # create-only condition received 412. Both requests count toward the write budget.
        return ConditionalWrite(False, attempts=2)

    monkeypatch.setattr(world.store, "put_pointer_if", lost)
    result = world.run(conn)
    assert result.outcome is Outcome.PUBLISHED
    assert result.writes is not None and result.writes.json()["puts"]["now"]["n"] == 2
    assert world.store.puts.count(NOW_KEY) == 1


def test_rejected_conditional_writes_stop_when_the_retry_budget_is_spent(
    conn: Connection, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    for _ in range(5):
        publish.take_seq(conn, now=world.now)
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    queries = 0

    def advancing_predecessor(data: bytes, etag: str | None) -> ConditionalWrite:
        nonlocal queries
        queries += 1
        previous = json.loads(data)
        previous["seq"] = queries
        world.store.put(NOW_KEY, manifest.dump(previous))
        return ConditionalWrite(False)

    monkeypatch.setattr(world.store, "put_pointer_if", advancing_predecessor)
    with pytest.raises(RuntimeError, match="did not converge"):
        world.run(conn)
    assert queries == 3
    assert manifest.read_now(world.store.objects[NOW_KEY]).seq == 3
    assert all(record["finished_at"] is None for record in world.passes())


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("seq", True),
        ("seq", 0),
        ("seq", -1),
        ("seq", "2"),
        ("v", True),
        ("streams", {}),
        ("manifest", "../wrong.json"),
    ],
)
def test_malformed_pointer_is_preserved(
    conn: Connection, world: World, field: str, value: Any
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    legitimate = world.plane().plan(seq=1, now=world.now, ready=[], published=[]).now
    item = json.loads(legitimate)
    item[field] = value
    previous = manifest.dump(item)
    world.store.put(NOW_KEY, previous)
    with pytest.raises(ValueError, match="invalid public pointer"):
        world.run(conn)
    assert world.store.objects[NOW_KEY] == previous
    assert world.passes()[0]["finished_at"] is None


def test_a_different_pointer_with_the_same_sequence_is_never_replaced(
    conn: Connection, world: World
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    different = world.plane().plan(seq=1, now=world.now, ready=[], published=[]).now
    world.store.put(NOW_KEY, different)
    with pytest.raises(ValueError, match="different bytes"):
        world.run(conn)
    assert world.store.objects[NOW_KEY] == different
    assert world.passes()[0]["finished_at"] is None


def test_an_object_whose_key_is_not_the_hash_of_its_bytes_is_refused(
    conn: Connection, world: World
) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 8 * MINUTE

    class Forger(DataPlane):
        def passing(
            self,
            *,
            seq: int,
            now: datetime,
            ready: Sequence[Interval],
            published: Sequence[Interval],
        ) -> Generator[Put, None, Plan]:
            yield Put("cdn/live/dt=2026-11-14/shards/" + "0" * 32 + ".arrow", b"x", "points")
            return (yield from super().passing(seq=seq, now=now, ready=ready, published=published))

    plane = Forger(dataplane.lake_reader(world.store.get))
    with pytest.raises(ValueError, match="not the hash"):
        world.run(conn, plane)
    assert world.store.puts == []


# --- Over time -----------------------------------------------------------------------------


def test_the_hourly_cut_makes_a_pass_that_compacts_the_hour(conn: Connection, world: World) -> None:
    plane = world.plane()  # one publisher, running throughout
    for n in range(4):
        world.load(EN, HOUR + n * Q, at=HOUR + n * Q + 2 * MINUTE)
        world.load(TR, HOUR + n * Q, at=HOUR + n * Q + 3 * MINUTE)
        world.now = HOUR + n * Q + 4 * MINUTE
        assert world.run(conn, plane).outcome is Outcome.PUBLISHED
        world.now += MINUTE
        assert world.run(conn, plane).outcome is Outcome.IDLE
    world.now = HOUR + timedelta(hours=1, minutes=14)
    assert world.run(conn, plane).outcome is Outcome.IDLE
    world.now = HOUR + timedelta(hours=1, minutes=15)
    result = world.run(conn, plane)
    assert result.outcome is Outcome.PUBLISHED and result.published == ()
    cold = dataplane.cold_start(world.store.get)
    assert cold.manifest.open == ()
    assert cold.hourly is not None and [h.hour for h in cold.hourly.hours] == [HOUR]
    assert len(cold.intervals) == 8
    world.now += MINUTE
    assert world.run(conn, plane).outcome is Outcome.IDLE


def test_an_interval_older_than_the_window_is_published_with_no_objects(
    conn: Connection, world: World, row: ReadRow
) -> None:
    old = HOUR - timedelta(hours=30)
    world.load(EN, old)
    world.load(TR, old)
    world.now = HOUR + 20 * MINUTE
    result = world.run(conn)
    assert result.outcome is Outcome.PUBLISHED
    assert row(EN, old)["state"] == "published"
    assert not any("/shards/" in k or "/titles/" in k for k in world.store.puts)
    assert dataplane.cold_start(world.store.get).intervals == frozenset()


def test_a_late_stream_is_published_on_its_own_in_a_later_pass(
    conn: Connection, world: World, row: ReadRow
) -> None:
    world.load(EN, HOUR, at=HOUR)
    world.set_state(TR, HOUR, "listed")
    world.now = HOUR + 15 * MINUTE
    assert world.run(conn).outcome is Outcome.PUBLISHED
    world.admin.execute("delete from ingest.interval where stream = 'translated'")
    world.load(TR, HOUR, at=HOUR + 20 * MINUTE)
    world.now = HOUR + 20 * MINUTE
    result = world.run(conn)
    assert [(i.stream, i.stamp) for i in result.published] == [(TR, HOUR)]
    assert (row(EN, HOUR)["seq"], row(TR, HOUR)["seq"]) == (1, 2)
    cold = dataplane.cold_start(world.store.get)
    assert cold.hourly is not None
    assert [h.stamps for h in cold.hourly.hours] == [{EN: (HOUR,), TR: ()}, {EN: (), TR: (HOUR,)}]


# --- The process ---------------------------------------------------------------------------


def test_a_second_publisher_process_exits_with_its_own_status(
    connect: Callable[[], Connection], world: World
) -> None:
    holder = connect()
    assert publish.lock(holder)
    stop = threading.Event()
    status = publisher.serve(connect(), world.store, stop, pass_seconds=0.01)
    assert status == publisher.EXIT_LOCKED


class StopAtFirstWait(threading.Event):
    """Ends `serve` the first time it has nothing left to do."""

    def wait(self, timeout: float | None = None) -> bool:
        self.set()
        return True


def newest_stamp() -> datetime:
    """The quarter hour the real clock is in: `serve` runs on the database's own time."""
    now = datetime.now(UTC)
    return now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0)


def serve_until_idle(conn: Connection, world: World) -> list[tuple[str | None, str | None]]:
    pings: list[tuple[str | None, str | None]] = []

    def pinger(url: str | None, failure: str | None = None) -> bool:
        pings.append((url, failure))
        return True

    status = publisher.serve(
        conn, world.store, StopAtFirstWait(), healthcheck_url="https://hc.test/x", pinger=pinger
    )
    assert status == 0
    return pings


def test_the_process_publishes_and_pings_while_both_streams_are_fresh(
    connect: Callable[[], Connection], world: World, row: ReadRow
) -> None:
    stamp = newest_stamp()
    for stream in Stream:
        world.load(stream, stamp, at=stamp)
    pings = serve_until_idle(connect(), world)
    assert pings == [("https://hc.test/x", None)]
    assert row(EN, stamp)["state"] == "published"
    assert NOW_KEY in world.store.objects


@pytest.mark.parametrize("stopped", [(EN,), (TR,), (EN, TR)])
def test_a_commit_does_not_report_health_while_a_stream_has_stopped(
    connect: Callable[[], Connection], world: World, stopped: tuple[Stream, ...]
) -> None:
    """The dead-man switch used to be fed by any committed pass, so the hourly tidy-up passes
    kept it quiet for a day after the last file."""
    for stream in Stream:
        age = timedelta(hours=2) if stream in stopped else timedelta(0)
        world.load(stream, newest_stamp() - age, at=newest_stamp() - timedelta(hours=1))
    pings = serve_until_idle(connect(), world)
    assert NOW_KEY in world.store.objects, "the pass itself committed"
    assert ("https://hc.test/x", None) not in pings


def test_freshness_reads_the_newest_published_and_the_newest_listed_stamp(
    conn: Connection, world: World
) -> None:
    empty = freshness.read(conn)
    assert [(s.stream, s.published, s.listed) for s in empty] == [
        (EN, None, None),
        (TR, None, None),
    ]
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.now = HOUR + 5 * MINUTE
    assert world.run(conn).outcome is Outcome.PUBLISHED
    world.load(EN, HOUR + Q)  # loaded, not published
    world.set_state(TR, HOUR + 2 * Q, "listed")
    read = freshness.read(conn)
    assert [(s.stream, s.published, s.listed) for s in read] == [
        (EN, HOUR, HOUR + Q),
        (TR, HOUR, HOUR + 2 * Q),
    ]
    assert abs(read[0].now - datetime.now(UTC)) < timedelta(minutes=5)


def test_files_without_articles_do_not_keep_the_alarm_quiet(conn: Connection, world: World) -> None:
    world.load(EN, HOUR)
    world.load(TR, HOUR)
    world.load(EN, HOUR + Q, rows=0)
    world.load(TR, HOUR + Q, rows=0)
    world.now = HOUR + 20 * MINUTE
    assert world.run(conn).outcome is Outcome.PUBLISHED
    read = freshness.read(conn)
    assert [(s.published, s.listed, s.shown) for s in read] == [(HOUR, HOUR + Q, HOUR + Q)] * 2
    assert "have no articles" in read[0].describe()


def test_a_publisher_whose_passes_all_fail_still_reports_the_stopped_streams(
    connect: Callable[[], Connection], world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: Any, **__: Any) -> publish.Result:
        raise LookupError("a lake file is missing")

    monkeypatch.setattr(publish, "run", broken)
    monkeypatch.setattr(freshness, "SETTLE", 0.0)
    world.set_state(EN, newest_stamp(), "listed")
    ((url, failure),) = serve_until_idle(connect(), world)
    assert url == "https://hc.test/x"
    assert failure is not None and "english: nothing is published" in failure
    assert "stuck on this node" in failure and "translated" in failure


@pytest.mark.parametrize("damage", ["missing", "cut short"])
def test_one_damaged_file_does_not_stop_the_process_from_publishing_the_rest(
    connect: Callable[[], Connection], world: World, row: ReadRow, damage: str
) -> None:
    """It used to raise in every pass, each 30 seconds after the last, and publish nothing."""
    stamp = newest_stamp()
    for n in range(3):
        for stream in Stream:
            world.load(stream, stamp - n * Q, at=stamp)
    bad = row(TR, stamp - Q)["parquet_key"]
    if damage == "missing":
        del world.store.objects[bad]
    else:
        world.store.objects[bad] = world.store.objects[bad][:-20]
    pings = serve_until_idle(connect(), world)
    states = {(s, n): row(s, stamp - n * Q)["state"] for s in Stream for n in range(3)}
    assert states.pop((TR, 1)) == "loaded"
    assert set(states.values()) == {"published"}
    assert len(dataplane.cold_start(world.store.get).intervals) == 5
    assert pings == [("https://hc.test/x", None)]


def test_a_file_whose_repair_keeps_failing_is_reported_once_and_the_check_stays_green(
    connect: Callable[[], Connection], world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(freshness, "SETTLE", 0.0)
    stamp = newest_stamp()
    for n in range(2):
        for stream in Stream:
            world.load(stream, stamp - n * Q, at=stamp)
    world.admin.execute(
        "update ingest.interval set aside_at = now() - interval '61 minutes',"
        " aside_reason = 'the zip cannot be opened'"
        " where (stream, stamp) = ('english', %s)",
        (stamp - Q,),
    )
    ((_, failure),) = serve_until_idle(connect(), world)
    assert failure is not None and "english" in failure
    assert "the zip cannot be opened" in failure and "everything else is published" in failure


def test_the_process_stops_when_another_publisher_overtakes_it(
    connect: Callable[[], Connection], world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.load(EN, HOUR, at=HOUR - timedelta(hours=1))
    rogue = connect()
    real_take = publish.take_seq

    def take_then_overtaken(conn: Connection, *, now: datetime | None = None) -> int:
        seq = real_take(conn, now=now)
        real_take(rogue)  # a publisher without the lock takes the next number at once
        return seq

    monkeypatch.setattr(publish, "take_seq", take_then_overtaken)
    status = publisher.serve(connect(), world.store, threading.Event(), pass_seconds=0.01)
    assert status == publisher.EXIT_FENCED
    assert NOW_KEY not in world.store.objects


def test_upgrade_reuses_sealed_and_open_references_without_reencoding_legacy_rows(
    conn: Connection, world: World
) -> None:
    for offset in (0, 1):
        stamp = HOUR + timedelta(hours=offset)
        for stream in Stream:
            world.load(stream, stamp)
        world.now = stamp + 4 * MINUTE
        assert world.run(conn).outcome is Outcome.PUBLISHED
    world.now = HOUR + timedelta(hours=1, minutes=18)
    previous = world.run(conn)
    assert previous.seq is not None
    # Exact old-writer bytes for these two stamps. Generated with test_dataplane.Ledger's
    # synthetic inputs at b94cd153, including both kinds of original title reference.
    with ZipFile(Path(__file__).parents[1] / "fixtures/publisher-v1.zip") as fixture:
        old_objects = {key: fixture.read(key) for key in fixture.namelist()}
    world.store.objects.update(old_objects)
    old = dataplane.cold_start(world.store.get)
    assert old.now.seq == previous.seq and old.hourly is not None and old.manifest.open
    world.admin.execute(
        "update ingest.publish_pass set objects = objects - 'layout' - 'compaction_hour'"
    )
    world.admin.execute(
        "update ingest.publish_pass set manifest_key = %s where seq = %s",
        ("cdn/" + old.now.manifest, old.now.seq),
    )

    def no_legacy_read(key: str) -> tuple[bytes, bytes]:
        raise AssertionError("the upgrade attempted to re-encode a historical lake file")

    before = set(world.store.objects)
    world.store.puts.clear()
    advanced = world.run(conn, DataPlane(no_legacy_read))
    assert advanced.plan
    assert advanced.plan.hours == old.hourly.hours
    assert advanced.plan.open == old.manifest.open
    for key, data in old_objects.items():
        if key != NOW_KEY:
            assert world.store.get(key) == data
    journal = f"cdn/{manifest.read_now(world.store.objects[NOW_KEY]).journal}"
    assert set(world.store.puts) == {advanced.plan.manifest_key, journal, NOW_KEY}
    assert before <= set(world.store.objects)
    assert dataplane.cold_start(world.store.get).intervals == {
        (s, HOUR + timedelta(hours=n)) for s in Stream for n in range(2)
    }


def test_a_pass_allocated_before_the_cut_keeps_its_membership_after_a_late_commit(
    conn: Connection, world: World
) -> None:
    for stream in Stream:
        world.load(stream, HOUR)
    world.now = HOUR + 3 * MINUTE
    assert world.run(conn).outcome is Outcome.PUBLISHED
    for stream in Stream:
        world.load(stream, HOUR + Q)
    world.now = HOUR + timedelta(hours=1, minutes=14)
    steps = publish.run_pass(conn, world.store, world.plane(), clock=world.clock)
    step_to(steps, Point.COMMIT)
    world.now += 2 * MINUTE
    with pytest.raises(StopIteration) as finished:
        next(steps)
    assert finished.value.value.outcome is Outcome.PUBLISHED
    result = world.run(conn)
    assert result.plan and result.plan.hours and result.plan.open == ()
    assert set(result.plan.kinds.values()) >= {"hour-points", "hour-index"}
    assert len(result.plan.hours) == 1
    assert result.plan.hours[0].stamps[EN] == (HOUR, HOUR + Q)


def test_restart_after_two_seals_only_compacts_the_current_hour(
    conn: Connection, world: World
) -> None:
    stamps = [HOUR, HOUR + timedelta(hours=1)]
    for stamp in stamps:
        for stream in Stream:
            world.load(stream, stamp)
        world.now = stamp + 3 * MINUTE
        assert world.run(conn).outcome is Outcome.PUBLISHED
    before = dataplane.cold_start(world.store.get)
    assert before.hourly is not None
    world.now = HOUR + timedelta(hours=2, minutes=18)
    resumed = world.run(conn)
    assert resumed.plan and [h.hour for h in resumed.plan.hours] == stamps
    assert resumed.plan.hours[0] == before.hourly.hours[0]  # missed seal retains its original
    assert not resumed.plan.open
    assert list(resumed.plan.kinds.values()).count("hour-index") <= 1
    expected = {(s, t) for s in Stream for t in stamps}
    assert dataplane.cold_start(world.store.get).intervals == expected
    restarted_again = world.run(conn)
    assert restarted_again.plan and restarted_again.plan.hours == resumed.plan.hours
    assert restarted_again.plan.open == resumed.plan.open


def test_unknown_layout_in_the_active_window_stops_before_replacing_the_pointer(
    conn: Connection, admin: Connection, world: World
) -> None:
    world.load(EN, HOUR, at=HOUR - timedelta(hours=1))
    first = world.run(conn)
    assert first.outcome is publish.Outcome.PUBLISHED
    before = world.store.get(NOW_KEY)
    admin.execute(
        """update ingest.publish_pass set objects = jsonb_set(objects, '{layout}', '3')
           where seq = %s""",
        (first.seq,),
    )
    world.now += timedelta(hours=1)
    with pytest.raises(ValueError, match="unsupported publisher layout"):
        world.run(conn)
    assert world.store.get(NOW_KEY) == before
