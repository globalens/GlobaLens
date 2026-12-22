"""Which commit the site is built from, and the deploy's own shell steps, run against stand-ins."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from infra.ci.tests.steps import ROOT, git, job, shell, step

SCRIPT = ROOT / "infra" / "ci" / "site_release.py"
HOST = "globalens.example.workers.dev"
LIVE: dict[str, str | None] = {"site": HOST, "dataPlane": "https://pub-0.r2.dev/"}


class Repo:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.git("init", "-q", "-b", "main")
        (folder / "deploy").mkdir()

    def git(self, *args: str) -> str:
        return git(self.folder, *args)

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
    no_storage = repo.commit({**LIVE, "dataPlane": None})
    elsewhere = repo.commit({**LIVE, "site": "another.example.workers.dev"})
    for lock, reason in (
        ('primary = "paid"\n', "names no release yet"),
        (release(old), "older than the checks"),
        (release(unnamed), "does not name"),
        (release(no_storage), "does not name"),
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


def deploy(name: str) -> str:
    return step("site.yml", "deploy", name)["run"]


BEFORE = "Note the version that is live now"
BACK = "Go back to the version before, when a check failed"


def versions(**share: int) -> str:
    listed = [{"version_id": name, "percentage": percent} for name, percent in share.items()]
    return f"echo '{json.dumps({'versions': listed})}'"


def test_the_live_version_is_noted_before_anything_changes(tmp_path: Path) -> None:
    done = shell(tmp_path, deploy(BEFORE), {"mise": versions(small=10, main=90)})
    assert (done.code, done.output) == (0, "version=main\n")


def test_only_a_clear_answer_counts_as_a_first_deploy(tmp_path: Path) -> None:
    gone = 'echo "This Worker does not exist on your account. [code: 10007]" >&2; exit 1'
    done = shell(tmp_path, deploy(BEFORE), {"mise": gone})
    assert (done.code, done.output) == (0, "")
    for trouble in ('echo "Authentication error [code: 10000]" >&2; exit 1', "echo '{}'", "true"):
        done = shell(tmp_path, deploy(BEFORE), {"mise": trouble})
        assert done.code != 0 and done.output == ""


def go_back(folder: Path, *, before: str = "good", live: str, rollback: int = 0, smoke: int = 0):
    answers = (
        f'case "$*" in *rollback*) exit {rollback};; *status*) {versions(**{live: 100})};;'
        f" *smoke*) exit {smoke};; esac"
    )
    return shell(folder, deploy(BACK), {"mise": answers}, BEFORE=before, SOURCE="abc", HOST=HOST)


def test_a_failed_check_puts_the_version_before_back_up_and_checks_it(tmp_path: Path) -> None:
    done = go_back(tmp_path, live="good")
    assert done.code == 0 and "good, is back and passes them" in done.out
    assert "wrangler rollback good --yes" in done.calls
    # The checks run on what is up now, not on the commit that failed.
    assert f"--site https://{HOST}" in done.calls and "--commit" not in done.calls
    # Old news is no fault of the version before either.
    assert go_back(tmp_path, live="good", smoke=3).code == 0
    done = go_back(tmp_path, live="good", smoke=1)
    assert done.code == 1 and "does not pass them either" in done.out


def test_a_failed_return_says_what_is_still_live(tmp_path: Path) -> None:
    for live, rollback in (("good", 1), ("bad", 0)):
        done = go_back(tmp_path, live=live, rollback=rollback)
        assert done.code == 1 and "::error" in done.out
        assert "STILL LIVE" in done.out and "is back" not in done.out
    done = go_back(tmp_path, before="", live="bad")
    assert done.code == 1 and "still up" in done.out and done.calls == ""


def test_a_check_that_was_cancelled_sends_it_back_too() -> None:
    found = step("site.yml", "deploy", BACK)["if"]
    assert found == "(failure() || cancelled()) && steps.deploy.outcome != 'skipped'"


def test_old_news_turns_the_run_red_and_leaves_the_site_up(tmp_path: Path) -> None:
    check = deploy("Check it from outside")
    for code, ends, output in ((0, 0, ""), (1, 1, ""), (3, 0, "old=true\n"), (124, 124, "")):
        done = shell(tmp_path, check, {"mise": f"exit {code}"}, HOST=HOST, SOURCE="abc")
        assert (done.code, done.output) == (ends, output)
        assert f"--site https://{HOST} --commit abc" in done.calls
        assert "--max-age-minutes 90" in done.calls
    # After the step that goes back, so that it cannot set it off.
    last = job("site.yml", "deploy")["steps"][-1]
    assert last["if"] == "steps.check.outputs.old == 'true'"
    assert shell(tmp_path, last["run"], {}).code == 1


def test_a_run_started_again_cannot_put_an_older_release_up(tmp_path: Path) -> None:
    # The first job reads today's main. "Re-run failed jobs" skips it, so the deploy looks again.
    first = job("site.yml", "ready")["steps"][1]
    assert first["with"]["ref"] == "main"
    origin, here = tmp_path / "origin", tmp_path / "here"
    (origin / "deploy").mkdir(parents=True)
    git(origin, "init", "-q", "-b", "main")
    (origin / "deploy/prod.lock").write_text(release("a" * 40))
    git(origin, "add", "-A")
    git(origin, "commit", "-q", "-m", "an older release")
    git(tmp_path, "clone", "-q", str(origin), str(here))
    look = deploy("Make sure main still names this release")
    assert shell(here, look, {}, SOURCE="a" * 40).code == 0
    (origin / "deploy/prod.lock").write_text(release("b" * 40))
    git(origin, "commit", "-q", "-am", "a newer release")
    done = shell(here, look, {}, SOURCE="a" * 40)
    assert done.code == 1 and "was not put up" in done.out
