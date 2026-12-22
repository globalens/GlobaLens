"""The plan and apply steps of the infrastructure workflow, against a stand-in for OpenTofu.

PATH holds only the stand-ins, so no test can reach the real tool. The stand-in records each call
and answers from files the test writes.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "infra" / "ci" / "stacks.py"

TOFU = """#!{python}
import json, pathlib, sys
home = pathlib.Path({home!r})
stack = pathlib.Path(sys.argv[1].removeprefix("-chdir=")).name
verb, rest = sys.argv[2], sys.argv[3:]
with (home / "calls").open("a") as log:
    log.write(" ".join([stack, verb, *[a for a in rest if a.startswith("-lock=")]]) + "\\n")
plan = json.loads((home / "plans.json").read_text()).get(stack, {{}})
if verb == "plan":
    sys.exit(1 if plan == "broken" else 2 if plan else 0)
if verb == "show":
    print(json.dumps(plan) if "-json" in rest else plan.get("text", f"the plan of {{stack}}"))
"""
CONFTEST = """#!{python}
import json, sys
plan = json.load(sys.stdin)
sys.exit(any("delete" in c["change"]["actions"] for c in plan.get("resource_changes", [])))
"""


def change(address: str, *actions: str, after: object = None) -> dict[str, Any]:
    return {"address": address, "change": {"actions": list(actions), "after": after}}


def plan(*changes: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {"resource_changes": list(changes), **extra}


class Runner:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.bin = folder / "bin"
        self.bin.mkdir()
        for name, text in (("tofu", TOFU), ("conftest", CONFTEST)):
            tool = self.bin / name
            tool.write_text(text.format(python=sys.executable, home=str(folder)))
            tool.chmod(0o755)
        for name in ("sh", "dirname"):
            real = next(p for p in (Path("/bin") / name, Path("/usr/bin") / name) if p.exists())
            (self.bin / name).symlink_to(real)
        self.plans()

    def plans(self, **stacks: object) -> None:
        (self.folder / "plans.json").write_text(json.dumps(stacks))

    def run(self, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        for name in ("calls", "output", "summary"):
            (self.folder / name).write_text("")
        keys = {
            "CLOUDFLARE_API_TOKEN": "test",
            "AWS_ACCESS_KEY_ID": "test",
            "AWS_SECRET_ACCESS_KEY": "test",
            "TF_VAR_cloudflare_account_id": "0" * 32,
            "TF_VAR_state_passphrase": "test",
        }
        return subprocess.run(
            [sys.executable, "-I", str(SCRIPT), *args],
            env={
                "PATH": str(self.bin),
                "GITHUB_OUTPUT": str(self.folder / "output"),
                "GITHUB_STEP_SUMMARY": str(self.folder / "summary"),
                **keys,
                **env,
            },
            capture_output=True,
            text=True,
            check=False,
        )

    def calls(self) -> list[str]:
        return (self.folder / "calls").read_text().splitlines()

    def summary(self) -> str:
        return (self.folder / "summary").read_text()

    def changed(self) -> list[dict[str, str]]:
        return json.loads((self.folder / "output").read_text().removeprefix("changed="))


@pytest.fixture
def runner(tmp_path: Path) -> Runner:
    return Runner(tmp_path)


BUCKET = change("cloudflare_r2_bucket.cdn", "create", after={"name": "a-bucket"})


def test_plan_reports_the_stacks_that_would_change_and_applies_nothing(runner: Runner) -> None:
    runner.plans(storage=plan(BUCKET))
    result = runner.run("plan")
    assert result.returncode == 0, result.stdout + result.stderr
    assert [item["stack"] for item in runner.changed()] == ["storage"]
    assert "the plan of storage" in runner.summary()
    assert "bootstrap: no changes" in runner.summary()
    # Stubs have no backend yet. A read-only key cannot lock, so a plan never tries to.
    assert "web: nothing to plan yet" in runner.summary()
    assert [call for call in runner.calls() if " plan" in call] == [
        "bootstrap plan -lock=false",
        "storage plan -lock=false",
    ]
    assert not any(" apply" in call for call in runner.calls())


def test_apply_does_what_was_shown(runner: Runner) -> None:
    runner.plans(storage=plan(BUCKET))
    runner.run("plan")
    shown = runner.changed()[0]["digest"]
    result = runner.run("apply", "storage", "--digest", shown)
    assert result.returncode == 0, result.stdout + result.stderr
    # It holds the state's lock, and touches the one stack it was given.
    assert runner.calls() == [
        "storage init",
        "storage plan",
        "storage show",
        "storage show",
        "storage apply",
    ]


def test_apply_stops_when_the_plan_is_not_the_one_that_was_shown(runner: Runner) -> None:
    runner.plans(storage=plan(BUCKET))
    runner.run("plan")
    shown = runner.changed()[0]["digest"]
    renamed = change("cloudflare_r2_bucket.cdn", "create", after={"name": "another-bucket"})
    runner.plans(storage=plan(renamed))
    result = runner.run("apply", "storage", "--digest", shown)
    assert result.returncode == 1
    assert "no longer the one that was shown" in runner.summary()
    assert "storage apply" not in runner.calls()


def test_apply_has_nothing_to_do_when_the_change_is_already_there(runner: Runner) -> None:
    assert runner.run("apply", "storage", "--digest", "0" * 64).returncode == 0
    assert "storage apply" not in runner.calls()


def test_the_policy_stops_a_plan_that_destroys(runner: Runner) -> None:
    destroy = plan(change("cloudflare_r2_bucket.lake", "delete"))
    runner.plans(storage=destroy)
    assert runner.run("plan").returncode == 1
    assert "infra/policy refuses the plan for storage" in runner.summary()
    assert (runner.folder / "output").read_text() == ""
    assert runner.run("apply", "storage", "--digest", "0" * 64).returncode == 1
    assert "storage apply" not in runner.calls()


def test_one_broken_stack_stops_every_apply_but_the_others_are_still_shown(runner: Runner) -> None:
    runner.plans(bootstrap="broken", storage=plan(BUCKET))
    assert runner.run("plan").returncode == 1
    assert "bootstrap: failed" in runner.summary() and "the plan of storage" in runner.summary()
    assert (runner.folder / "output").read_text() == ""


def test_a_plan_too_long_to_show_in_full_is_not_offered_for_approval(runner: Runner) -> None:
    runner.plans(storage=plan(BUCKET, text="a line of the plan\n" * 11_000))
    assert runner.run("plan").returncode == 1
    assert "cut short" in runner.summary()
    assert (runner.folder / "output").read_text() == ""


def test_the_digest_ignores_what_does_not_change_anything(runner: Runner) -> None:
    runner.plans(storage=plan(BUCKET, timestamp="1"))
    runner.run("plan")
    first = runner.changed()
    quiet = [change("cloudflare_r2_bucket.raw", "no-op"), change("data.x.y", "read")]
    runner.plans(storage=plan(BUCKET, *quiet, timestamp="2"))
    runner.run("plan")
    assert runner.changed() == first
    outputs = {"host": {"actions": ["create"], "after": "x"}}
    runner.plans(storage=plan(BUCKET, output_changes=outputs))
    runner.run("plan")
    assert runner.changed() != first


def test_a_missing_key_is_named_before_anything_runs(runner: Runner) -> None:
    result = runner.run("plan", TF_VAR_state_passphrase="")
    assert result.returncode == 1
    assert "Missing TF_VAR_state_passphrase" in result.stdout
    assert runner.calls() == []


def test_the_server_is_not_applied_from_here(runner: Runner) -> None:
    assert runner.run("apply", "node-paid", "--digest", "0" * 64).returncode == 2
    assert runner.calls() == []
