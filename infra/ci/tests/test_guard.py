"""What the first job of each workflow asks GitHub before anything with a key may run."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from infra.ci.tests.steps import RULES, environment, github, policies, protected, rules, shell

SCRIPT = Path(__file__).resolve().parents[1] / "guard.py"
GOOD = protected("e")


def ask(folder: Path, answers: dict[str, Any], *checks: str) -> list[str]:
    done = shell(
        folder, f"python3 -I '{SCRIPT}' {' '.join(checks)}", {"gh": github(folder, answers)}
    )
    assert done.code == 0, done.out
    return done.out.splitlines()


EVERY = ("main", "only-main:e", "asks:e")


def test_nothing_is_said_when_everything_is_in_place(tmp_path: Path) -> None:
    assert ask(tmp_path, GOOD, *EVERY) == []


def test_silence_from_github_counts_as_missing(tmp_path: Path) -> None:
    assert len(ask(tmp_path, {}, *EVERY)) == 3
    garbled = dict.fromkeys(GOOD, "not json")
    assert len(ask(tmp_path, garbled, *EVERY)) == 3


@pytest.mark.parametrize(
    ("answer", "named"),
    [
        ([], "a pull request for every change"),
        (rules("pull_request"), "a pull request for every change"),
        (rules("required_status_checks"), "the check ci-ok"),
        (rules(check="another-check"), "the check ci-ok"),
        (rules("update"), "updates by the owner only"),
        (rules("non_fast_forward"), "no force push"),
        (rules("deletion"), "no deletion"),
    ],
)
def test_each_missing_part_of_the_rule_on_main_is_named(
    tmp_path: Path, answer: list[dict[str, Any]], named: str
) -> None:
    (line,) = ask(tmp_path, GOOD | {RULES: answer}, *EVERY)
    assert named in line and "docs/runbooks/README.md, step 1" in line


@pytest.mark.parametrize(
    "answers",
    [
        {"environments/e": environment(custom=False)},
        {"environments/e": {"deployment_branch_policy": None}},
        {"environments/e/deployment-branch-policies": policies()},
        {"environments/e/deployment-branch-policies": policies("main", "claude/*")},
        {"environments/e/deployment-branch-policies": policies("*")},
        {"environments/e/deployment-branch-policies": policies("main", kind="tag")},
    ],
)
def test_an_environment_another_branch_can_reach_is_refused(
    tmp_path: Path, answers: dict[str, Any]
) -> None:
    (line,) = ask(tmp_path, GOOD | answers, "only-main:e")
    assert "for the branch main only" in line


def test_an_environment_that_asks_nobody_is_refused(tmp_path: Path) -> None:
    none: dict[str, Any] = {"protection_rules": []}
    for answer in (environment(reviewers=0), none):
        (line,) = ask(tmp_path, GOOD | {"environments/e": answer}, "asks:e")
        assert "required reviewer" in line


def test_a_misspelt_check_stops_the_job(tmp_path: Path) -> None:
    for wrong in ((), ("mian",), ("only-main:",)):
        with pytest.raises(AssertionError):
            ask(tmp_path, GOOD, *wrong)
