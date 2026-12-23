"""The chaos harness's judge: what makes a run of the harness fail."""

from collections import Counter
from dataclasses import replace

import pytest

from apps.worker.chaos import report
from apps.worker.chaos.control import Options, Result
from apps.worker.chaos.mutants import MUTANTS
from apps.worker.chaos.verdict import Final, Site, Tables
from apps.worker.chaos.world import World

WORLD = World(1, 6, 1)
SITE = Site(digest="d", content="c", objects=1, articles=1, lost=0, doubled=0, problems=[])
FINAL = Final(SITE, Tables(digest="t", files=1, problems=[]))


def _result(options: Options, final: Final | None = FINAL, *, trace: str = "x") -> Result:
    none: Counter[object] = Counter()
    return Result(options, final, [], none, none, none, none, none, trace, 1, 1.0)  # pyright: ignore[reportArgumentType]


def _troubles(**changed: Result) -> list[str]:
    results = {"clean": _result(Options()), "seed 1": _result(Options.chaos(1))}
    results["seed 1, again"] = _result(Options.chaos(1))
    for name in MUTANTS:
        caught = _result(Options.chaos(1, mutant=name))
        caught.violations.append("a rule was broken")
        results[f"{name} 1"] = caught
    results.update({title.replace("_", " "): result for title, result in changed.items()})
    return report.judge(WORLD, results, {}, seconds=1.0).troubles


def test_equal_runs_and_caught_mutants_are_good() -> None:
    assert _troubles() == []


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
    assert _troubles(seed_1=_result(Options.chaos(1), trace="y")) == [
        "seed 1: the same seed did not give the same run"
    ]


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
