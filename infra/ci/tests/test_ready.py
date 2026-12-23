"""The first job of each workflow, and the steps that guard what is public, run against stand-ins.

Each first job is run with everything in place, and then with one thing missing at a time. It must
go on in the first case only.
"""

from __future__ import annotations

import hashlib
import io
import json
import tarfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest

from infra.ci.tests.steps import (
    RULES,
    Done,
    checkout,
    environment,
    git,
    github,
    job,
    policies,
    protected,
    shell,
    step,
)

SETUP = {"SWITCH": "on", "ACCOUNT": "0" * 32, "SUBDOMAIN": "example"}
ON_MAIN = {"GITHUB_REF": "refs/heads/main"}
FROM_HERE = {"HEAD_REPO": "o/r", "AUTHOR": "User", "SENDER": "User", "NUMBER": "7"}
HEAD = "a" * 40
PULL = {
    "number": 7,
    "state": "open",
    "user": {"type": "User"},
    "head": {"sha": HEAD, "repo": {"full_name": "o/r"}},
}
PULLS = f"commits/{HEAD}/pulls?per_page=100"
BUILT = "actions/runs/5/artifacts?name=preview"


@dataclass(frozen=True)
class Look:
    """One workflow's first job: what it needs, and what it hands on when all of it is there."""

    workflow: str
    env: dict[str, str]
    environments: tuple[str, ...]
    output: str
    asks: bool = False
    limited: bool = True
    answers: dict[str, Any] = field(default_factory=dict[str, Any])

    def run(self, folder: Path, answers: dict[str, Any] | None = None, **env: str) -> Done:
        """`answers` replaces some of GitHub's, and None takes one away."""
        given = {**protected(*self.environments), **self.answers, **(answers or {})}
        known = {path: answer for path, answer in given.items() if answer is not None}
        script = job(self.workflow, "ready")["steps"][-1]
        if self.workflow == "site.yml":
            script = step(self.workflow, "ready", "Look for the switch and the account")
        tools = {"gh": github(folder, known)}
        return shell(checkout(folder), script["run"], tools, **{**self.env, **env})


LOOKS = {
    "free preview": Look(
        "free-preview.yml",
        SETUP | ON_MAIN | {"ACTION": "put up", "EDITIONS": "o/editions"},
        ("free-preview",),
        "host=globalens-preview.example.workers.dev\npublish=true\n",
        asks=True,
    ),
    "infrastructure": Look(
        "infrastructure.yml", SETUP | ON_MAIN | {"EVENT": "push"}, ("production",), "go=true\n"
    ),
    "infrastructure, pull request": Look(
        "infrastructure.yml",
        SETUP | FROM_HERE | {"EVENT": "pull_request"},
        ("infrastructure-plan",),
        "go=true\n",
        asks=True,
        limited=False,
    ),
    "site": Look("site.yml", SETUP, ("production",), "host=globalens.example.workers.dev\n"),
    "map": Look(
        "basemap-publish.yml",
        SETUP | ON_MAIN | {"BUILD": "newest"},
        ("production",),
        "public=https://pub-0.r2.dev/\n",
    ),
    "server": Look(
        "rebuild.yml",
        {"SWITCH": "on", "CONFIRM": "erase the server", "GITHUB_RUN_ATTEMPT": "1"} | ON_MAIN,
        ("server",),
        "go=true\n",
        asks=True,
    ),
    "page, build": Look(
        "site-preview.yml",
        SETUP | FROM_HERE,
        ("site-preview",),
        "host=globalens-pr-7.example.workers.dev\n",
    ),
    "page, publish": Look(
        "site-preview-publish.yml",
        SETUP | {"EVENT": "workflow_run", "HEAD": HEAD, "RUN": "5"},
        ("site-preview",),
        "number=7\nhost=globalens-pr-7.example.workers.dev\n",
        answers={PULLS: [PULL], BUILT: {"artifacts": [{"expired": False}]}},
    ),
}
EVERY = pytest.mark.parametrize("look", LOOKS.values(), ids=LOOKS)


@EVERY
def test_a_complete_setup_goes_on(look: Look, tmp_path: Path) -> None:
    done = look.run(tmp_path)
    assert (done.code, done.output) == (0, look.output), done.out
    assert "::" not in done.out


@EVERY
def test_a_run_without_the_switch_or_the_protection_is_a_notice(look: Look, tmp_path: Path) -> None:
    (name,) = look.environments
    lacking: list[Done] = [
        look.run(tmp_path, SWITCH="off"),
        look.run(tmp_path, SWITCH=""),
        look.run(tmp_path, {RULES: []}),
        look.run(tmp_path, {RULES: None}),
        look.run(tmp_path, {f"environments/{name}": None}),
    ]
    if look.asks:
        lacking.append(look.run(tmp_path, {f"environments/{name}": environment(reviewers=0)}))
    if look.limited:
        others = {f"environments/{name}/deployment-branch-policies": policies("main", "*")}
        lacking.append(look.run(tmp_path, others))
    if "GITHUB_REF" in look.env:
        lacking.append(look.run(tmp_path, GITHUB_REF="refs/heads/another"))
    if "HEAD_REPO" in look.env:
        lacking.append(look.run(tmp_path, HEAD_REPO="fork/r"))
    for done in lacking:
        assert (done.code, done.output) == (0, ""), done.out
        assert "::notice" in done.out


def test_a_bot_gets_no_page(tmp_path: Path) -> None:
    for who in ("AUTHOR", "SENDER"):
        assert LOOKS["page, build"].run(tmp_path, None, **{who: "Bot"}).output == ""


def test_the_server_is_erased_only_by_a_new_run_with_the_right_words(tmp_path: Path) -> None:
    for wrong, why in (
        ({"CONFIRM": "yes"}, "the words"),
        ({"GITHUB_RUN_ATTEMPT": "2"}, "start a new run"),
    ):
        done = LOOKS["server"].run(tmp_path, None, **wrong)
        assert (done.code, done.output) == (0, "") and why in done.out
    # "Re-run failed jobs" does not ask `ready` again.
    assert "github.run_attempt == 1" in job("rebuild.yml", "rebuild")["if"]


def pull(**changed: Any) -> dict[str, Any]:
    return {PULLS: [{**PULL, **changed}]}


def test_a_page_goes_up_only_for_the_newest_commit_of_an_open_pull_request(tmp_path: Path) -> None:
    look = LOOKS["page, publish"]
    fork = {"sha": HEAD, "repo": {"full_name": "fork/r"}}
    newer = {"sha": "b" * 40, "repo": {"full_name": "o/r"}}
    none: dict[str, Any] = {PULLS: []}
    for answers in (
        none,
        pull(state="closed"),
        pull(user={"type": "Bot"}),
        pull(head=fork),
        pull(head=newer),
    ):
        assert look.run(tmp_path, answers).output == "sweep=true\n"
    # Two that share a newest commit, a run that built nothing, and files that are gone.
    unclear: list[dict[str, Any]] = [
        {PULLS: [PULL, {**PULL, "number": 8}]},
        {BUILT: {"artifacts": []}},
        {BUILT: {"artifacts": [{"expired": True}]}},
    ]
    for answers in unclear:
        done = look.run(tmp_path, answers)
        assert (done.code, done.output) == (0, "") and "::notice" in done.out
    assert look.run(tmp_path, EVENT="schedule", HEAD="", RUN="").output == "sweep=true\n"


def test_taking_the_preview_down_waits_for_no_switch_and_is_red_when_it_cannot(
    tmp_path: Path,
) -> None:
    look = LOOKS["free preview"]
    down = {"ACTION": "take down", "SWITCH": "off", "EDITIONS": ""}
    done = look.run(tmp_path, {RULES: []}, **down)
    assert done.code == 0
    assert done.output == "host=globalens-preview.example.workers.dev\nremove=true\n"
    for lost in ({"ACCOUNT": ""}, {"SUBDOMAIN": ""}, {"GITHUB_REF": "refs/heads/another"}):
        done = look.run(tmp_path, None, **{**down, **lost})
        assert (done.code, done.output) == (1, "")
        assert "::error" in done.out and "NOT taken down" in done.out


def test_a_day_that_nobody_approved_does_not_go_up(tmp_path: Path) -> None:
    look = LOOKS["free preview"]
    look.run(tmp_path)
    edition = tmp_path / "apps/web/free-preview/edition.json"
    script = job(look.workflow, "ready")["steps"][-1]["run"]
    edition.write_text(json.dumps({"day": None, "sha256": None, "bytes": None}))
    done = shell(tmp_path, script, {"gh": github(tmp_path, protected("free-preview"))}, **look.env)
    assert (done.code, done.output) == (0, "") and "names the approved day" in done.out


def packed(name: str) -> bytes:
    file = io.BytesIO()
    with tarfile.open(fileobj=file, mode="w:gz") as archive:
        archive.addfile(tarfile.TarInfo(name), io.BytesIO())
    return file.getvalue()


def test_only_the_bytes_the_owner_approved_are_unpacked(tmp_path: Path) -> None:
    fetch = step("free-preview.yml", "publish", "Fetch the approved day and check its hash")["run"]
    approved = packed("now.json")
    pin = {"day": "2026-11-14", "sha256": hashlib.sha256(approved).hexdigest(), "bytes": 1}
    checkout(tmp_path)
    (tmp_path / "apps/web/free-preview/edition.json").write_text(json.dumps(pin))
    (tmp_path / "asset").write_bytes(approved)
    gh = {"gh": f'cp "{tmp_path}/asset" "{tmp_path}/day.tar.gz"'}
    done = shell(tmp_path, fetch, gh, EDITIONS="o/editions")
    assert done.code == 0, done.out
    assert "release download day-2026-11-14 --repo o/editions" in done.calls
    assert (tmp_path / "edition/now.json").exists()
    (tmp_path / "asset").write_bytes(packed("another.json"))
    done = shell(tmp_path, fetch, gh, EDITIONS="o/editions")
    assert done.code != 0 and not (tmp_path / "edition/another.json").exists()


def test_a_run_started_again_cannot_bring_back_a_day_main_took_out(tmp_path: Path) -> None:
    origin, here = tmp_path / "origin", tmp_path / "here"
    checkout(origin)
    git(origin, "init", "-q", "-b", "main")
    git(origin, "add", "-A")
    git(origin, "commit", "-q", "-m", "a day")
    git(tmp_path, "clone", "-q", str(origin), str(here))
    look = step("free-preview.yml", "publish", "Make sure main still approves this day")["run"]
    assert shell(here, look, {}).code == 0
    (origin / "unrelated").write_text("x")
    git(origin, "add", "-A")
    git(origin, "commit", "-q", "-m", "something else")
    assert shell(here, look, {}).code == 0
    (origin / "apps/web/free-preview/edition.json").write_text('{"day": null}')
    git(origin, "commit", "-q", "-am", "take the day out")
    done = shell(here, look, {})
    assert done.code == 1 and "::error" in done.out


def test_a_preview_that_fails_its_checks_comes_down_or_says_it_is_still_up(tmp_path: Path) -> None:
    down = step("free-preview.yml", "publish", "Take it down when a check failed")
    # A failed upload changed nothing, so what was up before stays.
    assert '\'["success", "cancelled"]\'), steps.deploy.outcome' in down["if"]
    assert down["if"].startswith("(failure() || cancelled())")
    script = checkout(tmp_path) / "infra/ci/workers.py"
    script.write_text("import sys; print(*sys.argv[1:])")
    done = shell(tmp_path, down["run"], {})
    assert "delete globalens-preview" in done.out and "was taken down" in done.out
    script.write_text("raise SystemExit(1)")
    done = shell(tmp_path, down["run"], {})
    assert done.code == 1 and "STILL UP" in done.out and "was taken down" not in done.out


def test_the_checks_from_outside_ask_for_the_commit_that_went_up(tmp_path: Path) -> None:
    check = step("free-preview.yml", "publish", "Check it from outside")["run"]
    done = shell(tmp_path, check, {"mise": "exit 1"}, HOST="h", GITHUB_SHA="abc")
    assert done.code == 1 and "smoke.ts --site https://h --commit abc" in done.calls


@pytest.mark.parametrize(("answer", "gone"), [("404", True), ("200", False), ("000", False)])
def test_only_nothing_here_counts_as_gone(tmp_path: Path, answer: str, gone: bool) -> None:
    look = step("free-preview.yml", "remove", "Make sure it is gone")["run"]
    curl = f"printf {answer}; [ {answer} != 000 ]"
    done = shell(
        tmp_path, look.replace("seq 1 30", "seq 1 2"), {"curl": curl, "sleep": ":"}, HOST="h"
    )
    assert done.code == (0 if gone else 1)
    assert ("::error" in done.out) is not gone
