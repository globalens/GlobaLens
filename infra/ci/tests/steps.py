"""Run a workflow's own shell steps as GitHub does, with a stand-in for every tool that would reach
the network."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[3]
# A step that reaches for one of these without a stand-in of its own fails, and calls nothing.
NETWORK = ("curl", "docker", "gh", "mise", "sleep")


def job(workflow: str, name: str) -> dict[str, Any]:
    return yaml.safe_load((ROOT / ".github/workflows" / workflow).read_text())["jobs"][name]


def step(workflow: str, of: str, name: str) -> dict[str, Any]:
    return next(s for s in job(workflow, of)["steps"] if s.get("name") == name)


@dataclass(frozen=True)
class Done:
    code: int
    out: str
    output: str
    calls: str


def shell(folder: Path, script: str, tools: dict[str, str], **env: str) -> Done:
    """`tools` maps a program to the shell text, or the Python after a #!, that stands in for it."""
    bin_ = folder / "bin"
    bin_.mkdir(exist_ok=True)
    for name in NETWORK:
        body = tools.get(name, f"echo 'no stand-in for {name}' >&2; exit 99")
        text = f'#!/bin/bash\necho "{name} $*" >> "{folder}/calls"\n{body}\n'
        (bin_ / name).write_text(body if body.startswith("#!") else text)
        (bin_ / name).chmod(0o755)
    if not (bin_ / "python3").exists():
        (bin_ / "python3").symlink_to(sys.executable)
    (folder / "output").write_text("")
    (folder / "calls").write_text("")
    done = subprocess.run(
        ["bash", "-e", "-o", "pipefail", "-c", script],
        cwd=folder,
        env={
            "PATH": f"{bin_}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            "GITHUB_OUTPUT": str(folder / "output"),
            "GITHUB_REPOSITORY": "o/r",
            "RUNNER_TEMP": str(folder),
            **env,
        },
        capture_output=True,
        text=True,
        check=False,
    )
    output, calls = ((folder / name).read_text() for name in ("output", "calls"))
    return Done(done.returncode, done.stdout + done.stderr, output, calls)


def git(folder: Path, *args: str) -> str:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
    command = ["git", *identity, "-c", "commit.gpgsign=false", *args]
    return subprocess.run(
        command, cwd=folder, capture_output=True, text=True, check=True
    ).stdout.strip()


def github(folder: Path, answers: dict[str, Any]) -> str:
    """A stand-in for `gh api <path>` that knows these paths of the repository and no others."""
    file = folder / "github.json"
    file.write_text(json.dumps(answers))
    return f"""#!{sys.executable}
import json, pathlib, subprocess, sys
answers = json.loads(pathlib.Path({str(file)!r}).read_text())
path = sys.argv[2].removeprefix("repos/o/r/")
if sys.argv[1] != "api" or path not in answers:
    sys.exit("gh: Not Found (HTTP 404)")
text = answers[path] if isinstance(answers[path], str) else json.dumps(answers[path])
if "--jq" in sys.argv:
    query = sys.argv[sys.argv.index("--jq") + 1]
    text = subprocess.run(
        ["jq", "--raw-output", query], input=text, capture_output=True, text=True, check=True
    ).stdout.strip()
print(text)
"""


RULES = "rules/branches/main?per_page=100"


def rules(*without: str, check: str = "ci-ok") -> list[dict[str, Any]]:
    checks = {"required_status_checks": [{"context": check}]}
    every: list[dict[str, Any]] = [
        {"type": "pull_request", "parameters": {"required_approving_review_count": 0}},
        {"type": "required_status_checks", "parameters": checks},
        {"type": "update"},
        {"type": "non_fast_forward"},
        {"type": "deletion"},
    ]
    return [rule for rule in every if rule["type"] not in without]


def environment(custom: bool = True, reviewers: int = 1) -> dict[str, Any]:
    return {
        "deployment_branch_policy": {
            "protected_branches": not custom,
            "custom_branch_policies": custom,
        },
        "protection_rules": [
            {"type": "branch_policy"},
            {"type": "required_reviewers", "reviewers": [{"type": "User"}] * reviewers},
        ],
    }


def policies(*names: str, kind: str = "branch") -> dict[str, Any]:
    return {"branch_policies": [{"name": name, "type": kind} for name in names]}


def protected(*environments: str) -> dict[str, Any]:
    """GitHub's answers when main and these environments are set up as the runbooks say."""
    answers: dict[str, Any] = {RULES: rules()}
    for name in environments:
        answers[f"environments/{name}"] = environment()
        answers[f"environments/{name}/deployment-branch-policies"] = policies("main")
    return answers


def checkout(folder: Path) -> Path:
    """The files the first jobs read, with an approved day and a site that has its storage."""
    (folder / "infra/ci").mkdir(parents=True, exist_ok=True)
    shutil.copy(ROOT / "infra/ci/guard.py", folder / "infra/ci/guard.py")
    preview = folder / "apps/web/free-preview"
    preview.mkdir(parents=True, exist_ok=True)
    (preview / "sample.ts").write_text("")
    (preview / "edition.json").write_text(
        json.dumps({"day": "2026-11-14", "sha256": "0" * 64, "bytes": 5})
    )
    production = {"site": None, "dataPlane": "https://pub-0.r2.dev/"}
    (folder / "apps/web/site.config.json").write_text(json.dumps({"production": production}))
    return folder
