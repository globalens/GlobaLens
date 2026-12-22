"""From a commit to a proposed lock, with a real Git repository and recorders for the registry and
GitHub's API. No engine and no network."""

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


def test_only_an_image_whose_inputs_changed_is_built_again(repo: Path) -> None:
    source = git(repo, "rev-parse", "HEAD")
    locked = Release(source, digests())
    assert release.plan(repo, None) == (True, list(NAMES)), "the first release needs all four"
    assert release.plan(repo, locked) == (False, [])
    commit(repo, **{"deploy/prod.lock": release.proposal(OWNER, locked), "docs/note.md": "x"})
    assert release.plan(repo, locked) == (False, []), "merging a release would propose another"
    commit(repo, **{"apps/web/page.tsx": "b"})
    assert release.plan(repo, locked) == (True, []), "the site ships without a new image"
    commit(repo, **{"db/roles.sql": "changed"})
    assert release.plan(repo, locked) == (True, ["migrate"])
    commit(repo, **{"uv.lock": "changed"})
    assert release.plan(repo, locked) == (True, ["migrate", "worker", "edge"])


def test_a_new_image_is_built_and_locked_before_the_parser_requires_it(
    repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Its files came with an earlier release: nothing but its absence from the lock says that it
    was never built."""
    locked = Release(commit(repo, api="files"), digests())
    lists_it = {"deploy/prod.lock": release.proposal(OWNER, locked), "deploy/release.py": "new"}
    source = commit(repo, **lists_it)
    monkeypatch.setitem(release.INPUTS, "api", ("api",))
    assert release.plan(repo, locked) == (True, ["api"])
    built = {"api": f"ghcr.io/globalens/api@sha256:{'a' * 64}"}
    github = GitHub(source)
    assert release.request(repo, built, call=github).startswith("opened")
    lock = base64.b64decode(github.writes["git/blobs"]["content"]).decode()
    assert parse_lock(lock).release == Release(source, digests() | built)


# --- the registry ----------------------------------------------------------------------------


def part(name: str) -> str:
    return "sha256:" + hashlib.sha256(name.encode()).hexdigest()


def half(arch: str, *images: str) -> dict[str, Any]:
    return {image: {"containerimage.digest": part(image + arch)} for image in images}


def index(image: str, *arches: str, **swapped: str) -> bytes:
    manifests = [
        {"platform": {"os": "linux", "architecture": a}, "digest": swapped.get(a, part(image + a))}
        for a in arches
    ]
    return json.dumps({"schemaVersion": 2, "manifests": manifests}).encode()


class Registry:
    def __init__(self, served: bytes) -> None:
        self.served = served
        self.commands: list[list[str]] = []

    def __call__(self, command: list[str], *, stdin: bytes | None = None) -> bytes:
        self.commands.append(command)
        return self.served if "inspect" in command else b""


def test_the_two_builds_are_joined_by_digest() -> None:
    raw = index("worker", "amd64", "arm64")
    registry = Registry(raw)
    built = [half("amd64", "worker"), half("arm64", "worker")]
    digest = hashlib.sha256(raw).hexdigest()
    assert release.join(built, "1" * 40, call=registry) == {
        "worker": f"ghcr.io/globalens/worker@sha256:{digest}"
    }
    assert registry.commands[0][-2:] == [
        "ghcr.io/globalens/worker@" + part("worker" + arch) for arch in ("amd64", "arm64")
    ]


@pytest.mark.parametrize(
    "raw",
    [
        index("worker", "amd64"),
        index("worker", "amd64", "arm64", "riscv64"),
        index("worker", "amd64", "arm64", arm64=part("someone else's")),
        json.dumps({"config": {}}).encode(),
        b"[]",
    ],
    ids=["one platform", "a third", "a moved tag", "not an index", "not an object"],
)
def test_an_index_that_is_not_exactly_what_was_built_is_refused(raw: bytes) -> None:
    built = [half("amd64", "worker"), half("arm64", "worker")]
    with pytest.raises(ValueError, match="exactly the two images|JSON object"):
        release.join(built, "1" * 40, call=Registry(raw))


def test_both_architectures_must_have_built_the_same_images() -> None:
    registry = Registry(b"")
    with pytest.raises(ValueError, match="different images"):
        release.join([half("amd64", "worker", "edge"), half("arm64", "worker")], "1", call=registry)
    assert registry.commands == []


@pytest.mark.parametrize("arch", ["amd64", "arm64"])
def test_a_build_pushes_by_digest_and_leaves_no_tag(arch: str) -> None:
    targets = json.loads(release.bake_override(arch))["target"]
    assert set(targets) == set(NAMES)
    for name, target in targets.items():
        assert target["platforms"] == [f"linux/{arch}"] and target["tags"] == []
        assert f"name=ghcr.io/globalens/{name},push=true,push-by-digest=true" in target["output"][0]
    with pytest.raises(ValueError, match="architecture"):
        release.bake_override("riscv64")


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

    def __init__(self, tip: str, branch: bool = False, number: int = 0) -> None:
        self.tip, self.branch, self.number = tip, branch, number
        self.writes: dict[str, Any] = {}
        self.reads: list[str] = []

    def __call__(self, command: list[str], *, stdin: bytes | None = None) -> bytes:
        assert command[:2] == ["gh", "api"]
        target = next(word for word in command if word.startswith("repos/"))
        target = target.removeprefix("repos/globalens/GlobaLens/")
        method = command[command.index("--method") + 1] + " " if "--method" in command else ""
        if stdin or method:
            self.writes[method + target] = json.loads(stdin) if stdin else None
            return b"f" * 40
        self.reads.append(target)
        if target == "commits/main":
            return self.tip.encode()
        if "matching-refs" in target:
            found = [{"ref": "refs/heads/deploy/next-release"}] if self.branch else []
            return json.dumps([*found, {"ref": "refs/heads/deploy/next-release-notes"}]).encode()
        assert target.startswith("pulls?")
        return json.dumps([{"number": self.number}] if self.number else []).encode()


def test_the_first_release_opens_one_pull_request_that_changes_only_the_lock(repo: Path) -> None:
    source = git(repo, "rev-parse", "HEAD")
    github = GitHub(source)
    assert release.request(repo, digests(), call=github).startswith("opened")
    writes = github.writes
    candidate = base64.b64decode(writes["git/blobs"]["content"]).decode()
    assert candidate == release.proposal(OWNER, Release(source, digests()))
    assert [entry["path"] for entry in writes["git/trees"]["tree"]] == ["deploy/prod.lock"]
    assert writes["git/trees"]["base_tree"] == git(repo, "rev-parse", "HEAD^{tree}")
    assert writes["git/commits"]["parents"] == [source]
    assert writes["git/refs"]["ref"] == "refs/heads/deploy/next-release"
    assert writes["pulls"]["head"] == "deploy/next-release" and writes["pulls"]["base"] == "main"
    assert "Approve workflows to run" in writes["pulls"]["body"]


def test_the_next_release_moves_the_same_pull_request_and_keeps_approved_digests(
    repo: Path,
) -> None:
    before = Release(git(repo, "rev-parse", "HEAD"), digests())
    locked = release.proposal(OWNER, before)
    source = commit(repo, **{"deploy/prod.lock": locked, "db/roles.sql": "changed"})
    built = {"migrate": digests("next ")["migrate"]}
    github = GitHub(source, branch=True, number=7)
    assert release.request(repo, built, call=github) == "refreshed pull request 7"
    writes = github.writes
    images = tomllib.loads(base64.b64decode(writes["git/blobs"]["content"]).decode())["images"]
    assert images == {**digests(), **built}
    moved = writes["PATCH git/refs/heads/deploy/next-release"]
    assert moved == {"sha": "f" * 40, "force": True}
    body = writes["PATCH pulls/7"]["body"]
    assert "| `migrate` | **new** |" in body and body.count("unchanged") == 3
    assert f"compare/{before.source}...{source}" in body


def test_a_forks_pull_request_from_the_same_branch_name_is_never_touched(repo: Path) -> None:
    """GitHub filters by branch name alone unless the owner is part of the question."""
    github = GitHub(git(repo, "rev-parse", "HEAD"), branch=True)
    release.request(repo, digests(), call=github)
    asked = [read for read in github.reads if read.startswith("pulls?")]
    assert asked == ["pulls?state=open&base=main&head=globalens:deploy/next-release"]


@pytest.mark.parametrize("branch", [True, False])
def test_main_back_at_the_locked_release_withdraws_the_proposal(repo: Path, branch: bool) -> None:
    locked = Release(git(repo, "rev-parse", "HEAD"), digests())
    commit(repo, **{"deploy/prod.lock": release.proposal(OWNER, locked)})
    commit(repo, **{"apps/web/page.tsx": "a mistake"})
    source = commit(repo, **{"apps/web/page.tsx": "a"})
    github = GitHub(source, branch=branch, number=7)
    assert "already releases" in release.request(repo, {}, call=github)
    wanted = {"DELETE git/refs/heads/deploy/next-release": None} if branch else {}
    assert github.writes == wanted


def test_a_run_that_main_has_overtaken_proposes_nothing(repo: Path) -> None:
    github = GitHub("9" * 40)
    assert "moved on" in release.request(repo, digests(), call=github)
    assert github.writes == {}


def test_a_release_with_an_image_missing_is_refused(repo: Path) -> None:
    github = GitHub(git(repo, "rev-parse", "HEAD"))
    with pytest.raises(ValueError, match="needs"):
        release.request(repo, {"worker": digests()["worker"]}, call=github)
    assert github.writes == {}
