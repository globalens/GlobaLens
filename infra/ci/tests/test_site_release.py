"""Which commit the site is built from, and the deploy's own shell steps, run against stand-ins."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "infra" / "ci" / "site_release.py"
HOST = "globalens.example.workers.dev"
LIVE: dict[str, str | None] = {"site": HOST, "dataPlane": "https://pub-0.r2.dev/"}


class Repo:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.git("init", "-q", "-b", "main")
        (folder / "deploy").mkdir()

    def git(self, *args: str) -> str:
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        command = ["git", *identity, "-c", "commit.gpgsign=false", *args]
        done = subprocess.run(command, cwd=self.folder, capture_output=True, text=True, check=True)
        return done.stdout.strip()

    def commit(self, production: dict[str, str | None], *, smoke: bool = True) -> str:
        web = self.folder / "apps" / "web"
        (web / "scripts").mkdir(parents=True, exist_ok=True)
        (web / "site.config.json").write_text(json.dumps({"production": production}))
        if smoke:
            (web / "scripts" / "smoke.ts").write_text("")
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", "a commit")
        return self.git("rev-parse", "HEAD")

    def read(self, lock: str) -> tuple[subprocess.CompletedProcess[str], str]:
        (self.folder / "deploy" / "prod.lock").write_text(lock)
        output = self.folder / "output"
        output.write_text("")
        done = subprocess.run(
            [sys.executable, "-I", str(SCRIPT), HOST],
            cwd=self.folder,
            env={"PATH": "/usr/bin:/bin:/usr/local/bin", "GITHUB_OUTPUT": str(output)},
            capture_output=True,
            text=True,
            check=False,
        )
        return done, output.read_text()


@pytest.fixture
def repo(tmp_path: Path) -> Repo:
    return Repo(tmp_path)


def release(source: str) -> str:
    return f'primary = "paid"\n[release]\nsource = "{source}"\n'


def test_the_release_is_the_commit_the_lock_names_not_the_newest(repo: Repo) -> None:
    source = repo.commit(LIVE)
    repo.commit(LIVE)
    done, output = repo.read(release(source))
    assert (done.returncode, output) == (0, f"source={source}\n")


def test_what_cannot_go_up_yet_is_a_notice(repo: Repo) -> None:
    old = repo.commit(LIVE, smoke=False)
    unnamed = repo.commit({"site": None, "dataPlane": None})
    elsewhere = repo.commit({**LIVE, "site": "another.example.workers.dev"})
    for lock, reason in (
        ('primary = "paid"\n', "names no release yet"),
        (release(old), "older than the checks"),
        (release(unnamed), "does not name"),
        (release(elsewhere), "does not name"),
    ):
        done, output = repo.read(lock)
        assert (done.returncode, output) == (0, "")
        assert done.stdout.startswith("::notice") and reason in done.stdout


def test_a_commit_that_is_not_on_main_is_refused(repo: Repo) -> None:
    repo.commit(LIVE)
    repo.git("switch", "-q", "-c", "side")
    side = repo.commit(LIVE)
    repo.git("switch", "-q", "main")
    for lock in (release(side), release("f" * 40), release("main")):
        done, output = repo.read(lock)
        assert (done.returncode, output) == (1, "")
        assert "::error" in done.stderr


def step(name: str) -> str:
    workflow = yaml.safe_load((ROOT / ".github/workflows/site.yml").read_text())
    return next(s["run"] for s in workflow["jobs"]["deploy"]["steps"] if s.get("name") == name)


def shell(folder: Path, script: str, mise: str, **env: str) -> tuple[int, str, str, str]:
    """Run a workflow step as GitHub does, with a stand-in for mise and all it would start."""
    tools = folder / "bin"
    tools.mkdir(exist_ok=True)
    (tools / "mise").write_text(f'#!/bin/bash\necho "$*" >> "{folder}/calls"\n{mise}\n')
    (tools / "mise").chmod(0o755)
    (folder / "output").write_text("")
    (folder / "calls").write_text("")
    done = subprocess.run(
        ["bash", "-e", "-o", "pipefail", "-c", script],
        env={
            "PATH": f"{tools}:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
            "GITHUB_OUTPUT": str(folder / "output"),
            "RUNNER_TEMP": str(folder),
            **env,
        },
        capture_output=True,
        text=True,
        check=False,
    )
    return (
        done.returncode,
        done.stdout,
        (folder / "output").read_text(),
        (folder / "calls").read_text(),
    )


BEFORE = "Note the version that is live now"
BACK = "Go back to the version before, when a check failed"


def test_the_live_version_is_noted_before_anything_changes(tmp_path: Path) -> None:
    live = json.dumps(
        {
            "versions": [
                {"version_id": "small", "percentage": 10},
                {"version_id": "main", "percentage": 90},
            ]
        }
    )
    code, _, output, _ = shell(tmp_path, step(BEFORE), f"echo '{live}'")
    assert (code, output) == (0, "version=main\n")


def test_only_a_clear_answer_counts_as_a_first_deploy(tmp_path: Path) -> None:
    gone = 'echo "This Worker does not exist on your account. [code: 10007]" >&2; exit 1'
    code, _, output, _ = shell(tmp_path, step(BEFORE), gone)
    assert (code, output) == (0, "")
    for trouble in ('echo "Authentication error [code: 10000]" >&2; exit 1', "echo '{}'", "true"):
        code, _, output, _ = shell(tmp_path, step(BEFORE), trouble)
        assert code != 0 and output == ""


def test_a_failed_check_puts_the_version_before_back_up(tmp_path: Path) -> None:
    code, out, _, calls = shell(tmp_path, step(BACK), "true", BEFORE="main", SOURCE="abc")
    assert code == 0 and "main, is live again" in out
    assert "wrangler rollback main --yes" in calls
    # Going back failed as well: the run must not say that it worked.
    code, out, _, _ = shell(tmp_path, step(BACK), "exit 1", BEFORE="main", SOURCE="abc")
    assert code != 0 and "live again" not in out
    code, out, _, calls = shell(tmp_path, step(BACK), "true", BEFORE="", SOURCE="abc")
    assert code != 0 and "still up" in out and calls == ""
