"""From a commit to a proposed lock, with a real Git repository, a dict for the registry and a
recorder for GitHub's API. No engine and no network."""

import base64
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tomllib
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from worker.prodlock import LockError, Release, parse_lock

ROOT = Path(__file__).resolve().parents[3]
PROGRAM = ROOT / "deploy/release.py"
NAMES = ("postgres", "migrate", "worker", "edge")
OWNER = (
    '# Owner notes\nprimary = "free"\n\n[drill]\nnode = "paid"\nservices = ["cloudflared", "api"]\n'
)


def _load() -> Any:
    spec = importlib.util.spec_from_file_location("globalens_release", PROGRAM)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


release = _load()


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", *args],
        cwd=repo,
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    ).stdout.strip()


def commit(repo: Path, **files: str) -> str:
    for name, text in files.items():
        path = repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "--message", "fixture")
    return git(repo, "rev-parse", "HEAD")


@pytest.fixture
def repo(tmp_path: Path) -> Iterator[Path]:
    path = tmp_path / "repo"
    path.mkdir()
    git(path, "init", "--quiet", "--initial-branch=main")
    files = {name: name for paths in release.INPUTS.values() for name in paths}
    commit(path, **files, **{"deploy/prod.lock": OWNER, "apps/web/page.tsx": "a"})
    yield path


def digests(seed: str = "") -> dict[str, str]:
    found = {name: hashlib.sha256((seed + name).encode()).hexdigest() for name in NAMES}
    return {name: f"ghcr.io/globalens/{name}@sha256:{value}" for name, value in found.items()}


# --- naming images after their inputs --------------------------------------------------------


def test_the_inputs_are_what_the_dockerfiles_copy() -> None:
    """A file added to a COPY and not to INPUTS would change an image without changing its name."""
    context = {"db/Dockerfile": "db/", "apps/worker/Dockerfile": ""}
    stages = {"postgres": {"server"}, "migrate": {"server", "migrate"}}
    for image, paths in release.INPUTS.items():
        dockerfile = "db/Dockerfile" if image in stages else "apps/worker/Dockerfile"
        copied = {"docker-bake.hcl", dockerfile, dockerfile + ".dockerignore"}
        stage = ""
        for line in (ROOT / dockerfile).read_text(encoding="utf-8").splitlines():
            if found := re.match(r"FROM \S+ AS (\S+)", line):
                stage = found[1]
            if line.startswith("COPY ") and "--from=" not in line:
                if image in stages and stage not in stages[image]:
                    continue
                sources = [w for w in line.split()[1:-1] if not w.startswith("--")]
                copied |= {context[dockerfile] + source.rstrip("/") for source in sources}
        assert set(paths) == copied, image
        for path in paths:
            assert (ROOT / path).exists(), path


def test_only_an_image_whose_inputs_changed_gets_a_new_name(repo: Path) -> None:
    before = release.references(repo)
    assert set(before) == set(NAMES)
    assert all(
        re.fullmatch(rf"ghcr\.io/globalens/{name}:inputs-[0-9a-f]{{20}}", ref)
        for name, ref in before.items()
    )
    commit(repo, **{"apps/web/page.tsx": "b"})
    assert release.references(repo) == before
    commit(repo, **{"db/roles.sql": "changed"})
    after = release.references(repo)
    assert {name for name in NAMES if after[name] != before[name]} == {"migrate"}
    (repo / "db/roles.sql").write_text("not committed")
    assert release.references(repo) == after


def test_a_release_is_proposed_only_when_something_that_ships_changed(repo: Path) -> None:
    source = git(repo, "rev-parse", "HEAD")
    assert release.changed_since(repo, None)
    locked = Release(source, digests())
    assert not release.changed_since(repo, locked)
    commit(repo, **{"deploy/prod.lock": release.proposal(OWNER, locked), "docs/note.md": "x"})
    assert not release.changed_since(repo, locked), "merging a release would propose another"
    commit(repo, **{"apps/web/page.tsx": "b"})
    assert release.changed_since(repo, locked)


# --- the registry ----------------------------------------------------------------------------


def index(*platforms: str) -> bytes:
    manifests = [
        {"platform": {"os": "linux", "architecture": arch}, "digest": "sha256:" + "0" * 64}
        for arch in platforms
    ]
    return json.dumps({"schemaVersion": 2, "manifests": manifests}).encode()


class Registry:
    def __init__(self, **served: bytes) -> None:
        self.served = served
        self.commands: list[list[str]] = []

    def __call__(self, command: list[str], *, stdin: bytes | None = None) -> bytes:
        self.commands.append(command)
        assert command[:3] == ["docker", "buildx", "imagetools"]
        if command[3] == "create":
            return b""
        image = command[-1].removeprefix("ghcr.io/globalens/").split(":")[0]
        if image not in self.served:
            raise subprocess.CalledProcessError(1, command)
        return self.served[image]


REFS = {name: f"ghcr.io/globalens/{name}:inputs-{'0' * 20}" for name in NAMES}


def test_a_digest_is_worked_out_from_the_bytes_the_registry_serves() -> None:
    raw = index("arm64", "amd64")
    found = release.digest(REFS["worker"], call=Registry(worker=raw))
    assert found == "sha256:" + hashlib.sha256(raw).hexdigest()


@pytest.mark.parametrize(
    "raw",
    [index("amd64"), index("amd64", "arm64", "arm"), json.dumps({"config": {}}).encode(), b"[]"],
    ids=["one platform", "a third platform", "not an index", "not an object"],
)
def test_an_image_without_exactly_both_architectures_is_refused(raw: bytes) -> None:
    with pytest.raises(ValueError, match=r"linux/arm64|not an index|JSON object"):
        release.digest(REFS["worker"], call=Registry(worker=raw))
    assert "worker" in release.missing(REFS, call=Registry(worker=raw))


def test_only_images_the_registry_lacks_are_built() -> None:
    both = index("amd64", "arm64")
    assert release.missing(REFS, call=Registry(postgres=both, migrate=both)) == ["worker", "edge"]


def test_each_architecture_is_pushed_under_the_name_the_join_reads() -> None:
    pushed = {
        tag
        for arch in ("amd64", "arm64")
        for target in json.loads(release.bake_override(REFS, arch))["target"].values()
        for tag in target["tags"]
    }
    registry = Registry(worker=index("amd64", "arm64"))
    release.join(REFS, ["worker"], "1" * 40, call=registry)
    created = registry.commands[0]
    assert created[created.index("--tag") + 1] == REFS["worker"]
    assert set(created[-2:]) <= pushed and len(set(created[-2:])) == 2
    with pytest.raises(ValueError, match="architecture"):
        release.bake_override(REFS, "riscv64")


# --- the lock --------------------------------------------------------------------------------


def test_a_proposal_keeps_every_owner_line_and_replaces_the_release() -> None:
    first = release.proposal(OWNER, Release("1" * 40, digests()))
    assert first.startswith(OWNER)
    assert parse_lock(first).drill == parse_lock(OWNER).drill
    second = release.proposal(first, Release("2" * 40, digests("next ")))
    assert second.startswith(OWNER)
    assert tomllib.loads(second)["release"] == {"source": "2" * 40}
    assert tomllib.loads(second)["images"] == digests("next ")
    assert release.proposal(second, Release("2" * 40, digests("next "))) == second


@pytest.mark.parametrize("change", ["partial", "mutable", "swapped", "source-only", "images-only"])
def test_an_incomplete_release_is_no_lock(change: str) -> None:
    images = digests()
    if change == "partial":
        del images["postgres"]
    if change == "mutable":
        images["worker"] = "ghcr.io/globalens/worker:latest"
    if change == "swapped":
        images["edge"] = images["migrate"]
    text = OWNER
    if change != "images-only":
        text += f'\n[release]\nsource = "{"1" * 40}"\n'
    if change != "source-only":
        text += "\n[images]\n" + "\n".join(f'{n} = "{ref}"' for n, ref in images.items())
    with pytest.raises(LockError):
        parse_lock(text)


# --- the pull request ------------------------------------------------------------------------


class GitHub:
    """Answers the few API calls `request` makes and keeps every write."""

    def __init__(self, tip: str, branch: bool = False, number: str = "") -> None:
        self.tip, self.branch, self.number = tip, branch, number
        self.writes: list[tuple[str, Any]] = []

    def __call__(self, command: list[str], *, stdin: bytes | None = None) -> bytes:
        words = " ".join(command)
        body = json.loads(stdin) if stdin else None
        if body is not None:
            method = "PATCH " if "PATCH" in command else ""
            target = next(word for word in command if word.startswith("repos/"))
            self.writes.append((method + target.split("GlobaLens/")[1], body))
            return b"f" * 40
        if "commits/main" in words:
            return self.tip.encode()
        if "matching-refs" in words:
            found = [{"ref": "refs/heads/deploy/next-release"}] if self.branch else []
            return json.dumps([*found, {"ref": "refs/heads/deploy/next-release-notes"}]).encode()
        if command[1:3] == ["pr", "list"]:
            return self.number.encode()
        assert command[1:3] == ["pr", "create"], command
        self.writes.append(("pr create", command))
        return b"https://github.com/globalens/GlobaLens/pull/1"


def test_the_first_release_opens_one_pull_request_that_changes_only_the_lock(repo: Path) -> None:
    source = git(repo, "rev-parse", "HEAD")
    candidate = release.proposal(OWNER, Release(source, digests()))
    github = GitHub(source)
    assert release.request(repo, candidate, call=github).endswith("/pull/1")
    writes = dict(github.writes)
    assert base64.b64decode(writes["git/blobs"]["content"]).decode() == candidate
    assert [entry["path"] for entry in writes["git/trees"]["tree"]] == ["deploy/prod.lock"]
    assert writes["git/trees"]["base_tree"] == git(repo, "rev-parse", "HEAD^{tree}")
    assert writes["git/commits"]["parents"] == [source]
    assert writes["git/refs"]["ref"] == "refs/heads/deploy/next-release"
    assert "Approve workflows to run" in writes["pr create"][-1]


def test_the_next_release_moves_the_same_pull_request_in_one_step(repo: Path) -> None:
    before = Release(git(repo, "rev-parse", "HEAD"), digests())
    locked = release.proposal(OWNER, before)
    source = commit(repo, **{"deploy/prod.lock": locked, "apps/web/page.tsx": "b"})
    images = {**digests(), "worker": digests("next ")["worker"]}
    candidate = release.proposal(locked, Release(source, images))
    github = GitHub(source, branch=True, number="7")
    assert release.request(repo, candidate, call=github) == "refreshed pull request 7"
    writes = dict(github.writes)
    assert writes["PATCH git/refs/heads/deploy/next-release"] == {"sha": "f" * 40, "force": True}
    body = writes["PATCH pulls/7"]["body"]
    assert "| `worker` | **new** |" in body and body.count("unchanged") == 3
    assert f"compare/{before.source}...{source}" in body


def test_a_run_that_main_has_overtaken_proposes_nothing(repo: Path) -> None:
    source = git(repo, "rev-parse", "HEAD")
    github = GitHub("9" * 40)
    candidate = release.proposal(OWNER, Release(source, digests()))
    assert "moved on" in release.request(repo, candidate, call=github)
    assert github.writes == []


def test_a_candidate_for_another_commit_is_refused(repo: Path) -> None:
    github = GitHub(git(repo, "rev-parse", "HEAD"))
    with pytest.raises(LockError):
        release.request(repo, release.proposal(OWNER, Release("1" * 40, digests())), call=github)
    assert github.writes == []
