"""The chaos harness's invented feed, and whether its verdict can say no."""

from datetime import timedelta
from pathlib import Path

import pytest
from gdelt import parse_gkg
from worker import feed, lake
from worker.dataplane import DataPlane, Interval, lake_reader
from worker.ledger import keys, tier1
from worker.store import FolderStore

from apps.worker.chaos.verdict import read_site
from apps.worker.chaos.world import DEAD, GAPS, File, Kind, World


@pytest.fixture(scope="module")
def world() -> World:
    return World(1, 6, 12)


def test_a_world_holds_one_of_each_kind(world: World) -> None:
    assert len(world.files) == 48
    assert {file.kind for file in world.files.values()} == set(Kind)


def test_a_day_is_192_files() -> None:
    assert len(World(1, 24, 1).files) == 192


def test_a_seed_is_the_whole_world(world: World) -> None:
    again, other = World(1, 6, 12), World(2, 6, 12)
    assert {k: f.data for k, f in again.files.items()} == {
        k: f.data for k, f in world.files.items()
    }
    assert {k: f.kind for k, f in other.files.items()} != {
        k: f.kind for k, f in world.files.items()
    }


def test_each_file_is_what_its_kind_says(world: World) -> None:
    for file in world.files.values():
        if file.kind in (Kind.NOT_A_ZIP, Kind.TWO_IN_ONE):
            with pytest.raises(tier1.Unreadable):
                tier1.unzip(file.data)
            continue
        parsed = parse_gkg(tier1.unzip(file.data))
        assert tier1.too_broken(parsed.stats) is (file.kind is Kind.TOO_BROKEN)
        if file.ends == "published":
            assert len(parsed.rows) == len(file.articles)
        settled = file.answer(world.settled)
        assert (settled == file.data) is (file.kind not in GAPS)
    assert {f.kind for f in world.files.values() if f.ends == "dead"} == DEAD


def test_the_listings_are_read_by_the_worker(world: World) -> None:
    for stream in feed.LASTUPDATE_URL:
        text = world.masterlist(stream, world.settled)
        listed = feed.parse_listing(text, stream)
        for (of, stamp), file in world.files.items():
            if of is stream:
                assert (stamp in listed) is (file.kind is not Kind.UNLISTED)
        assert world.lastupdate(stream, world.end - timedelta(days=1)) is None


def _publish(world: World, folder: Path, left_out: File | None, twice: File | None) -> None:
    """A site made in one pass from the feed itself, with one file missing or there twice."""
    store = FolderStore(folder)
    published: list[Interval] = []
    ready: list[Interval] = []
    for (stream, stamp), file in world.files.items():
        if file.ends != "published" or file is left_out:
            continue
        parsed = parse_gkg(tier1.unzip(file.data))
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = keys.lake_keys(stream, stamp, facts, display)
        store.put(facts_key, facts)
        store.put(display_key, display)
        started = stamp + timedelta(minutes=5)
        published.append(
            Interval(stream, stamp, facts_key, stamp, 1, started, pass_started_at=started)
        )
        if file is twice:
            ready.append(Interval(stream, stamp, facts_key, stamp, compacted=False))
    plan = DataPlane(lake_reader(store.get)).plan(
        seq=2, now=world.settled, ready=ready, published=published
    )
    for put in plan.puts:
        store.put(put.key, put.data)
    store.put("cdn/now.json", plan.now)


def test_the_verdict_counts_what_is_lost_and_what_is_doubled(world: World, tmp_path: Path) -> None:
    some = next(f for f in world.files.values() if f.kind is Kind.GOOD)

    _publish(world, tmp_path / "whole", None, None)
    whole = read_site(tmp_path / "whole", world)
    assert (whole.lost, whole.doubled, whole.problems) == (0, 0, [])
    assert whole.articles == sum(len(file.articles) for file in world.files.values())

    _publish(world, tmp_path / "short", some, None)
    short = read_site(tmp_path / "short", world)
    assert (short.lost, short.doubled) == (len(some.articles), 0)
    assert short.problems and short.digest != whole.digest and short.content != whole.content

    _publish(world, tmp_path / "twice", None, some)
    twice = read_site(tmp_path / "twice", world)
    assert (twice.lost, twice.doubled) == (0, len(some.articles))
    assert twice.problems and twice.digest != whole.digest and twice.content != whole.content
