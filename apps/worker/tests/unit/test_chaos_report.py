"""The chaos harness's judge: what makes a run of the harness fail."""

from collections import Counter
from dataclasses import replace
from typing import Any

import pytest

from apps.worker.chaos import places, report
from apps.worker.chaos.__main__ import (
    _arguments,  # pyright: ignore[reportPrivateUsage]
    _more,  # pyright: ignore[reportPrivateUsage]
)
from apps.worker.chaos.control import Options, Result
from apps.worker.chaos.mutants import MUTANTS
from apps.worker.chaos.places import Place
from apps.worker.chaos.verdict import Final, Site, Tables
from apps.worker.chaos.world import World

WORLD = World(1, 6, 1)
SITE = Site(digest="d", content="c", objects=1, articles=1, lost=0, doubled=0, problems=[])
FINAL = Final(SITE, Tables(digest="t", files=1, problems=[]))
EVERYWHERE = frozenset(places.PLACES - set(places.NOT_KILLED))


def _result(
    options: Options,
    final: Final | None = FINAL,
    *,
    trace: str = "x",
    killed: frozenset[Place] = EVERYWHERE,
    frozen: frozenset[Place] = EVERYWHERE,
    cut: frozenset[Place] = EVERYWHERE,
    pages: int = 1,
) -> Result:
    counts = Counter({"pages held against the feed": pages})
    return Result(
        options, final, [], Counter(), Counter(killed), Counter(killed), Counter(frozen),
        Counter(cut), counts, trace, 1, 1.0,
    )  # fmt: skip


def _troubles(*, night: bool = False, **changed: Result) -> list[str]:
    results = {"clean": _result(Options()), "seed 1": _result(Options.chaos(1))}
    if "seed_1" not in changed:
        results["seed 1, again"] = _result(Options.chaos(1))
    for name in MUTANTS:
        caught = _result(Options.chaos(1, mutant=name))
        caught.violations.append("a rule was broken")
        results[f"{name} 1"] = caught
    results.update({title.replace("_", " "): result for title, result in changed.items()})
    return report.judge(WORLD, results, {}, seconds=1.0, night=night).troubles


def test_equal_runs_and_caught_mutants_are_good() -> None:
    assert _troubles() == []
    assert _troubles(night=True) == []


NOWHERE: frozenset[Place] = frozenset()


def test_a_harness_that_does_nothing_is_a_failure() -> None:
    idle = _result(Options.chaos(1), killed=NOWHERE, frozen=NOWHERE, cut=NOWHERE, pages=0)
    assert _troubles(seed_1=idle) == [
        *(
            f"no {role} process was {what}"
            for what in ("killed", "frozen", "cut off from the database")
            for role in ("poll", "work", "publish")
        ),
        "no page was held against the feed",
    ]
    nothing = {"clean": _result(Options())}
    assert report.judge(WORLD, nothing, {}, seconds=1.0).troubles == ["no run was disturbed"]


@pytest.mark.parametrize("role", ["poll", "work", "publish"])
@pytest.mark.parametrize("fault", ["killed", "frozen", "cut"])
def test_a_role_that_was_left_alone_is_a_failure(role: str, fault: str) -> None:
    others = frozenset(place for place in EVERYWHERE if place.role != role)
    run = _result(Options.chaos(1), **{fault: others})  # pyright: ignore[reportArgumentType]
    (trouble,) = _troubles(seed_1=run)
    assert trouble.startswith(f"no {role} process was {fault}")


def test_a_night_that_missed_a_place_is_a_failure() -> None:
    missed = places.between("work", "start", "fence.lease")
    run = _result(Options.chaos(1), killed=EVERYWHERE - {missed})
    assert _troubles(seed_1=run) == []  # a short run cannot reach everything
    assert _troubles(night=True, seed_1=run) == [f"nothing was killed at `{missed}`"]


@pytest.mark.parametrize(
    ("final", "says"),
    [
        (Final(replace(SITE, digest="other"), FINAL.tables), "not that of the undisturbed run"),
        (Final(SITE, replace(FINAL.tables, digest="other")), "not that of the undisturbed run"),
        (Final(replace(SITE, lost=1), FINAL.tables), "1 articles lost"),
        (Final(replace(SITE, doubled=2), FINAL.tables), "2 doubled"),
        (Final(replace(SITE, problems=["a hole"]), FINAL.tables), "a hole"),
        (None, "not that of the undisturbed run"),
    ],
)
def test_a_different_end_is_a_failure(final: Final | None, says: str) -> None:
    assert any(says in trouble for trouble in _troubles(seed_1=_result(Options.chaos(1), final)))


def test_a_seed_that_does_not_replay_is_a_failure() -> None:
    runs: dict[str, Any] = {
        "seed 1": _result(Options.chaos(1), trace="y"),
        "seed 1, again": _result(Options.chaos(1)),
    }
    assert _troubles(**runs) == ["seed 1: the same seed did not give the same run"]


def test_after_an_outage_the_rows_are_compared_and_not_the_bytes() -> None:
    packed = Final(replace(SITE, digest="other"), FINAL.tables)
    assert _troubles(outage_1=_result(Options.chaos(1, outage=True), packed)) == []
    other = Final(replace(SITE, content="other"), FINAL.tables)
    assert _troubles(outage_1=_result(Options.chaos(1, outage=True), other)) != []


def test_a_broken_version_that_nobody_noticed_is_a_failure() -> None:
    results = {
        "clean": _result(Options()),
        "no-fence 1": _result(Options.chaos(1, mutant="no-fence")),
    }
    judged = report.judge(WORLD, results, {}, seconds=1.0)
    assert judged.troubles == ["the broken version no-fence was not caught in 1 runs"]


def test_a_run_that_crashed_or_is_missing_is_a_failure() -> None:
    judged = report.judge(WORLD, {}, {"clean": "Stuck: no answer"}, seconds=1.0)
    assert len(judged.troubles) == 2 and not judged.good
    assert "FAILED" in report.markdown(judged)


def test_the_summary_says_how_to_repeat_each_kind_of_run() -> None:
    results = {"clean": _result(Options()), "outage 7": _result(Options.chaos(7, outage=True))}
    text = report.markdown(report.judge(WORLD, results, {}, seconds=1.0))
    assert "--hours 6 --rows 1 --world 1 --seeds N`, or `--outages N`" in text


def test_a_named_seed_is_run_alone() -> None:
    def runs(*argv: str) -> tuple[list[int], list[int], list[int]]:
        given = _arguments(argv)
        return list(given.seeds), list(given.outages), list(given.mutant_seeds)

    assert runs("--seeds", "7") == ([7], [], [])
    assert runs("--outages", "7") == ([], [7], [])
    assert runs() == ([1, 2, 3, 4], [1], [1, 2])


def test_a_night_that_missed_a_place_tries_the_next_seeds() -> None:
    first, *_, last = _more([5, 6], [5])
    assert [title for title, _ in first] == ["seed 7", "seed 8", "outage 6", "outage 7"]
    assert [title for title, _ in last] == ["seed 11", "seed 12", "outage 10", "outage 11"]
    assert all(options.outage == title.startswith("outage") for title, options in first)
    assert _more([5], []) == []  # somebody wants these runs and no others


def test_a_kill_in_a_broken_version_does_not_count() -> None:
    missed = places.between("work", "start", "fence.lease")
    real = _result(Options.chaos(1), killed=EVERYWHERE - {missed})
    mutant = _result(Options.chaos(1, mutant=next(iter(MUTANTS))))
    assert report.spared([real, mutant]) == [missed]
    assert report.spared([real, _result(Options.chaos(2))]) == []
