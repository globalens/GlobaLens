"""The chaos harness's invented feed, and whether its verdict can say no."""

from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any, cast

import pytest
from gdelt import Stream, parse_gkg
from worker import feed, lake
from worker.dataplane import DataPlane, Interval, cold_start, lake_reader
from worker.ledger import keys, tier1
from worker.manifest import read_now
from worker.store import FolderStore

from apps.worker.chaos.verdict import (
    Auditor,
    _against_feed,  # pyright: ignore[reportPrivateUsage]
    _read_entry,  # pyright: ignore[reportPrivateUsage]
    read_site,
)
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
            for row, article in zip(parsed.rows, file.articles, strict=True):
                place = row.primary
                assert (0 if place is None else place.geo_type) == article.geo_type
        settled = file.answer(world.settled)
        assert (settled == file.data) is (file.kind not in GAPS)
    assert {f.kind for f in world.files.values() if f.ends == "dead"} == DEAD


def test_some_towns_are_named_too_late_to_have_a_place(world: World) -> None:
    late: list[int] = []
    for file in world.files.values():
        if file.kind is not Kind.GOOD:
            continue
        for line, article in zip(tier1.unzip(file.data).splitlines(), file.articles, strict=True):
            place = line.split(b"\t")[10]
            if place.startswith(b"4#") and int(place.rsplit(b"#", 1)[1]) > 250:
                late.append(article.geo_type)
    assert len(late) > 5 and set(late) == {0}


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


def _page(world: World, folder: Path) -> list[str]:
    """What is wrong with the page in `folder`, if every good file was published before it."""
    audit = Auditor(cast(Any, None), folder, world)
    for key, file in world.files.items():
        if file.ends == "published":
            audit.rows[key] = {
                "state": "published", "aside_at": None, "listed_at": key[1].isoformat(),
            }  # fmt: skip
    audit._due[2] = frozenset(audit.rows)  # pyright: ignore[reportPrivateUsage]
    audit.pointer("a test")
    assert audit.counts["pages held against the feed"] == 1
    return audit.violations


def test_a_page_is_held_against_the_ledger_and_the_feed(world: World, tmp_path: Path) -> None:
    some = next(f for f in world.files.values() if f.kind is Kind.GOOD)
    name = f"{some.stream.value} {some.stamp:%H:%M}"
    _publish(world, tmp_path / "whole", None, None)
    assert _page(world, tmp_path / "whole") == []

    _publish(world, tmp_path / "short", some, None)
    (short,) = _page(world, tmp_path / "short")
    assert short.endswith(f"{name} is published and is not on it")

    _publish(world, tmp_path / "twice", None, some)
    (twice,) = _page(world, tmp_path / "twice")
    assert twice.endswith(f"{name} is on it 2 times")


@pytest.mark.parametrize(
    ("was", "change", "says"),
    [
        (1, {"country": "XX"}, "articles counted for a country"),  # and its headline
        (4, {"geo_type": 0}, "articles on the map"),
        (4, {"title": "Another headline"}, "headlines"),
    ],
)
def test_a_page_is_held_against_each_article(
    tmp_path: Path, was: int, change: dict[str, Any], says: str
) -> None:
    world = World(1, 6, 12)
    _publish(world, tmp_path, None, None)
    file = next(f for f in world.files.values() if f.kind is Kind.GOOD)
    data, articles = file._made  # pyright: ignore[reportPrivateUsage]
    at = next(i for i, a in enumerate(articles) if a.geo_type == was and a.title is not None)
    changed = (*articles[:at], replace(articles[at], **change), *articles[at + 1 :])
    file.__dict__["_made"] = (data, changed)
    assert any(says in wrong for wrong in _page(world, tmp_path))


def test_an_old_time_for_the_newest_file_is_seen(world: World, tmp_path: Path) -> None:
    _publish(world, tmp_path, None, None)
    whole = read_site(tmp_path, world)
    pointer = tmp_path / "cdn/now.json"
    now = read_now(pointer.read_bytes())
    clock = now.streams[Stream.ENGLISH]
    assert clock is not None
    old = replace(clock, stamp=clock.stamp - timedelta(hours=3))
    pointer.write_bytes(replace(now, streams={**now.streams, Stream.ENGLISH: old}).bytes())
    (wrong,) = _page(world, tmp_path)
    assert wrong.endswith("it gives a wrong time for the newest english file")
    after = read_site(tmp_path, world)
    assert after.digest != whole.digest and after.content != whole.content


def test_a_headline_under_another_town_is_seen(world: World, tmp_path: Path) -> None:
    _publish(world, tmp_path, None, None)
    get = FolderStore(tmp_path).get
    hourly = cold_start(get).hourly
    assert hourly is not None
    entry = _read_entry(get, hourly.hours[0])
    assert entry.misplaced() == 0
    at = next(i for i, (_, cells) in enumerate(entry.titles) if cells is not None)
    entry.titles[at] = (entry.titles[at][0], frozenset({-1}))
    assert entry.misplaced() == 1
    assert any("another town" in wrong for wrong in _against_feed(entry, world))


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
