"""What CI runs to turn a commit on main into a release waiting for approval. No deployment.

    release.py plan      whether anything that ships changed since the locked release, and which
                         images have to be built for it
    release.py bake      the Bake override that builds images for one architecture
    release.py join      one two-architecture image out of the two single ones
    release.py request   open or refresh the one pull request that carries the release, or
                         withdraw it when main is back at what the lock already says
    release.py compose   resolve an approved checkout's Compose model

An image is rebuilt only if a committed file that goes into it (INPUTS) differs from the locked
release. The others keep the digest that the owner already approved, so a release that only
changes the site restarts nothing on the node. No tag in the registry is ever believed: digests
come from the approved lock or from this run's own builds. .github/workflows/images.yml runs
these in order; docs/adr/0036-publishing-images.md says why.
"""

import argparse
import base64
import hashlib
import json
import os
import subprocess
import sys
import tomllib
from collections.abc import Callable, Iterable
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, cast

from worker.prodlock import DIGEST, IMAGE_PREFIX, IMAGES, LockError, Release, parse_lock

REPOSITORY = "globalens/GlobaLens"
URL = f"https://github.com/{REPOSITORY}"
BRANCH = "deploy/next-release"
ARCHITECTURES = ("amd64", "arm64")

_WORKER = (
    "apps/jobs",
    "apps/worker/Dockerfile",
    "apps/worker/Dockerfile.dockerignore",
    "apps/worker/entrypoint.sh",
    "apps/worker/pyproject.toml",
    "apps/worker/src",
    "db/reports",
    "docker-bake.hcl",
    "metrics/one-offs.json",
    "packages/gdelt/pyproject.toml",
    "packages/gdelt/src",
    "packages/glcore/pyproject.toml",
    "packages/glcore/src",
    "pyproject.toml",
    "uv.lock",
)
_POSTGRES = ("db/Dockerfile", "db/Dockerfile.dockerignore", "db/postgresql.conf", "docker-bake.hcl")
INPUTS = {
    "postgres": _POSTGRES,
    "migrate": (*_POSTGRES, "db/migrate.sh", "db/migrations", "db/roles.sql"),
    "worker": _WORKER,
    "edge": _WORKER,
}
"""The committed files each image is built from. deploy/tests/unit/test_release.py checks the
list against every COPY in the Dockerfiles, so a new input cannot be forgotten."""

NOT_SHIPPED = (
    ".claude",
    ".devcontainer",
    ".github",
    "AGENTS.md",
    "CLAUDE.md",
    "README.md",
    "STATUS.md",
    "bench",
    "deploy/prod.lock",
    "deploy/tests",
    "docs",
    "infra",
    "lab",
)
"""A change to these alone is no release: neither the node nor the site is built from them.
prod.lock is here so that merging a release does not propose the next one."""

COMPOSE = "deploy/compose/node-paid/compose.yaml"
REPORTS = "deploy/compose/node-paid/reports.yaml"
REPORT_ROLES = ("report-generate", "report-deliver", "report-observe")
SERVICES = {
    "postgres": "postgres",
    "migrate": "migrate",
    "poll": "worker",
    "work": "worker",
    "publish": "worker",
    "cloudflared": "edge",
}

Run = Callable[..., bytes]


def run(command: list[str], *, stdin: bytes | None = None) -> bytes:
    return subprocess.run(command, input=stdin, check=True, stdout=subprocess.PIPE).stdout


def record(value: object) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("expected a JSON object")
    return cast("dict[str, Any]", value)


def git(checkout: Path, *args: str) -> bytes:
    return run(["git", "-C", str(checkout), *args])


def head(checkout: Path) -> str:
    return git(checkout, "rev-parse", "--verify", "HEAD^{commit}").decode().strip()


# --- the images ------------------------------------------------------------------------------


def changed(checkout: Path, since: str, *paths: str) -> bool:
    return bool(git(checkout, "diff", "--name-only", since, "HEAD", "--", *paths).strip())


def plan(checkout: Path, locked: Release | None) -> tuple[bool, list[str]]:
    """Whether this commit is a release, and the images it cannot take from the locked one."""
    if locked is None:
        return True, list(IMAGES)
    shipped = changed(checkout, locked.source, ".", *(f":(exclude){p}" for p in NOT_SHIPPED))
    build = [image for image in IMAGES if changed(checkout, locked.source, *INPUTS[image])]
    return shipped, build if shipped else []


def bake_override(arch: str) -> str:
    """docker-bake.hcl's targets for one architecture, pushed by digest and without a tag. The
    label is what links a new package to this repository on GitHub."""
    if arch not in ARCHITECTURES:
        raise ValueError(f"an architecture is one of {ARCHITECTURES}, not {arch!r}")
    push = "push=true,push-by-digest=true,name-canonical=true,oci-mediatypes=true"
    targets = {
        image: {
            "platforms": [f"linux/{arch}"],
            "tags": cast("list[str]", []),
            "labels": {"org.opencontainers.image.source": URL},
            "output": [f"type=image,name={IMAGE_PREFIX}{image},{push}"],
        }
        for image in IMAGES
    }
    return json.dumps({"target": targets}, indent=2) + "\n"


def join(built: Iterable[dict[str, Any]], source: str, *, call: Run = run) -> dict[str, str]:
    """One image for both architectures out of each pair in Bake's two metadata files. Returns
    the digests to lock, each worked out from the bytes the registry serves, which must hold
    the two images this run built and nothing else."""
    amd64, arm64 = built
    if set(amd64) != set(arm64) or not set(amd64) <= set(IMAGES):
        raise ValueError("the two architectures built different images")
    digests: dict[str, str] = {}
    for image in sorted(amd64):
        parts = [str(record(half[image])["containerimage.digest"]) for half in (amd64, arm64)]
        if not all(DIGEST.fullmatch(part) for part in parts):
            raise ValueError(f"Bake reported no digest for {image}")
        name = f"{IMAGE_PREFIX}{image}"
        about = {"source": URL, "revision": source, "title": image}
        notes = [f"index:org.opencontainers.image.{key}={value}" for key, value in about.items()]
        call(
            ["docker", "buildx", "imagetools", "create", "--tag", f"{name}:{source}"]
            + [word for note in notes for word in ("--annotation", note)]
            + [f"{name}@{part}" for part in parts]
        )
        raw = call(["docker", "buildx", "imagetools", "inspect", "--raw", f"{name}:{source}"])
        entries = record(json.loads(raw)).get("manifests")
        held = [
            (record(entry.get("platform")).get("architecture"), entry.get("digest"))
            for entry in map(record, cast("list[object]", entries or []))
        ]
        if set(held) != set(zip(ARCHITECTURES, parts, strict=True)) or len(held) != 2:
            raise ValueError(f"{name}:{source} does not hold exactly the two images built here")
        digests[image] = f"{name}@sha256:{hashlib.sha256(raw).hexdigest()}"
    return digests


# --- the lock --------------------------------------------------------------------------------


def proposal(original: str, release: Release) -> str:
    """Replace release-owned tables; verify every other original TOML value survives."""
    current = parse_lock(original)
    if current.release == release:
        return original
    retained: list[str] = []
    in_release = False
    for line in original.splitlines(keepends=True):
        # tomllib recognizes quoted table names and inline comments. Confirm the result below
        # before emitting it, including when a multiline literal resembles a table header.
        if line.lstrip().startswith("["):
            try:
                table = tomllib.loads(line)
            except tomllib.TOMLDecodeError:
                table = {}
            if table:
                in_release = next(iter(table)) in {"release", "images"}
        if not in_release:
            retained.append(line)
    prefix = "".join(retained)
    old = tomllib.loads(original)
    old.pop("release", None)
    old.pop("images", None)
    if tomllib.loads(prefix) != old:
        raise ValueError("cannot replace release tables while preserving the owner fields")
    block = f'[release]\nsource = "{release.source}"\n\n[images]\n'
    block += "".join(f'{name} = "{release.images[name]}"\n' for name in IMAGES)
    candidate = prefix.rstrip("\n") + "\n\n" + block
    if parse_lock(candidate).release != release:
        raise LockError("proposed lock failed to round-trip")
    return candidate


def request(checkout: Path, built: dict[str, str], *, call: Run = run) -> str:
    """Leave exactly the right pull request open: one from BRANCH, in this repository, that puts
    this commit in the lock, or none if the lock already says what main ships.

    The commit is made through GitHub's API on top of main, and the branch moves to it in one
    step, so the pull request never passes through an empty state that would close it."""
    source = head(checkout)
    api = f"repos/{REPOSITORY}/"

    def gh(*args: str, body: object = None) -> str:
        data = None if body is None else json.dumps(body).encode()
        extra = [] if body is None else ["--input", "-"]
        return call(["gh", "api", *args, *extra], stdin=data).decode().strip()

    if gh(api + "commits/main", "--jq", ".sha") != source:
        return "main has moved on; its own run proposes the release"
    current = (checkout / "deploy/prod.lock").read_text(encoding="utf-8")
    locked = parse_lock(current).release
    shipped, needed = plan(checkout, locked)
    branches = json.loads(gh(api + f"git/matching-refs/heads/{BRANCH}"))
    exists = any(entry["ref"] == f"refs/heads/{BRANCH}" for entry in branches)
    if not shipped:
        if exists:  # deleting the branch closes its pull request
            gh("--method", "DELETE", api + f"git/refs/heads/{BRANCH}")
        return "the lock already releases what main ships"
    if set(built) != set(needed):
        raise ValueError(f"this release needs {needed} built, not {sorted(built)}")
    release = Release(source, {**(locked.images if locked else {}), **built})
    candidate = proposal(current, release)

    title = f"chore(deploy): release {source[:7]}"
    content = {"content": base64.b64encode(candidate.encode()).decode(), "encoding": "base64"}
    blob = gh(api + "git/blobs", "--jq", ".sha", body=content)
    entry = {"path": "deploy/prod.lock", "mode": "100644", "type": "blob", "sha": blob}
    base = git(checkout, "rev-parse", "HEAD^{tree}").decode().strip()
    tree = gh(api + "git/trees", "--jq", ".sha", body={"base_tree": base, "tree": [entry]})
    made = {"message": title, "tree": tree, "parents": [source]}
    commit = gh(api + "git/commits", "--jq", ".sha", body=made)
    if exists:
        moved = {"sha": commit, "force": True}
        gh("--method", "PATCH", api + f"git/refs/heads/{BRANCH}", body=moved)
    else:
        gh(api + "git/refs", body={"ref": f"refs/heads/{BRANCH}", "sha": commit})
    text = {"title": title, "body": description(locked, release)}
    # The owner-qualified head leaves out a fork's pull request from a branch of the same name.
    owner = REPOSITORY.split("/")[0]
    mine = f"pulls?state=open&base=main&head={owner}:{BRANCH}"
    found = json.loads(gh(api + mine))
    if found:
        gh("--method", "PATCH", api + f"pulls/{found[0]['number']}", body=text)
        return f"refreshed pull request {found[0]['number']}"
    opened = {**text, "head": BRANCH, "base": "main"}
    return "opened " + gh(api + "pulls", "--jq", ".html_url", body=opened)


def description(before: Release | None, after: Release) -> str:
    """The pull request's text: what the owner approves by merging it."""
    lines = [f"Merging this releases [`{after.source[:7]}`]({URL}/commit/{after.source})."]
    if before is None:
        lines.append("It is the first release: the server starts running it.")
    else:
        span = f"{before.source}...{after.source}"
        lines.append(f"[Everything it changes]({URL}/compare/{span}) since the last release.")
    lines += ["", "| Image | On the server |", "|---|---|"]
    for image in IMAGES:
        same = before is not None and before.images[image] == after.images[image]
        lines.append(f"| `{image}` | {'unchanged' if same else '**new**'} |")
    lines += [
        "",
        "The server picks it up within a few minutes of the merge, and goes back to the last good "
        "release by itself if this one fails its checks. The site deploys from the same commit.",
        "",
        "GitHub does not start checks on a pull request a workflow opened. Press **Approve "
        "workflows to run** below, and merge when `ci-ok` is green.",
    ]
    return "\n".join(lines) + "\n"


def check_model(result: dict[str, Any], release: Release, lock_path: Path, reports: bool) -> None:
    services = record(result.get("services"))
    expected = dict(SERVICES)
    if reports:
        expected.update(dict.fromkeys(REPORT_ROLES, "worker"))
    if set(services) != set(expected):
        raise ValueError("the Compose service set differs from the released node contract")
    for service, image in expected.items():
        spec = record(services[service])
        if "build" in spec or spec.get("image") != release.images[image]:
            raise ValueError(f"{service} did not resolve to its approved image")
        if image not in {"worker", "edge"}:
            continue
        if service in REPORT_ROLES:
            if spec.get("profiles") != ["reports"]:
                raise ValueError(f"{service} must remain behind the reports profile")
            target, source, lock = (
                "/etc/globalens/deploy",
                lock_path.parent,
                "/etc/globalens/deploy/prod.lock",
            )
        else:
            target, source, lock = "/etc/globalens/prod.lock", lock_path, "/etc/globalens/prod.lock"
        mounts = [v for v in spec.get("volumes", []) if v.get("target") == target]
        if (
            record(spec.get("environment")).get("GL_PROD_LOCK") != lock
            or len(mounts) != 1
            or mounts[0].get("type") != "bind"
            or mounts[0].get("source") != str(source)
            or mounts[0].get("read_only") is not True
        ):
            raise ValueError(f"{service} must bind the approved lock read-only")


def compose(checkout: Path, env_file: Path) -> str:
    """Read the recipe from the build revision and mount the lock from the approval revision."""
    checkout = checkout.resolve()
    lock_path = checkout / "deploy/prod.lock"
    approved = git(checkout, "show", "HEAD:deploy/prod.lock")
    if lock_path.read_bytes() != approved:
        raise ValueError("working prod.lock differs from the selected commit")
    release = parse_lock(approved.decode()).release
    if release is None:
        raise ValueError("this pre-image lock has no node release to resolve")
    if git(checkout, "cat-file", "-t", release.source).strip() != b"commit":
        raise ValueError("release.source must resolve to a Git commit")
    git(checkout, "merge-base", "--is-ancestor", release.source, "HEAD")
    reports = bool(git(checkout, "ls-tree", "--name-only", release.source, "--", REPORTS))
    # Shell interpolation otherwise wins over --env-file. Host configuration comes from the
    # explicit file and image references always come from the reviewed lock.
    env = {k: v for k, v in os.environ.items() if not k.startswith(("GL_", "COMPOSE_"))}
    env.update({f"GL_{name.upper()}_IMAGE": ref for name, ref in release.images.items()})
    command = [
        "docker",
        "compose",
        "--project-directory",
        str((checkout / COMPOSE).parent),
        "--env-file",
        str(env_file.resolve()),
    ]
    with TemporaryDirectory() as folder:
        for path in [COMPOSE, REPORTS] if reports else [COMPOSE]:
            recipe = Path(folder) / Path(path).name
            recipe.write_bytes(git(checkout, "show", f"{release.source}:{path}"))
            command.extend(["-f", str(recipe)])
        if reports:
            # Include the definitions in config output. Their original startup profiles survive.
            command.extend(["--profile", "reports"])
        proc = subprocess.run(
            [*command, "config", "--format", "json"], stdout=subprocess.PIPE, check=True, env=env
        )
    check_model(record(json.loads(proc.stdout)), release, lock_path, reports)
    return proc.stdout.decode()


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)

    def command(name: str) -> argparse.ArgumentParser:
        added = commands.add_parser(name)
        added.add_argument("--checkout", type=Path, default=Path())
        return added

    command("plan")
    command("bake").add_argument("--arch", required=True, choices=ARCHITECTURES)
    for name in ("join", "request"):
        command(name).add_argument("--built", required=True, metavar="JSON")
    command("compose").add_argument("--env-file", required=True, type=Path)
    args = parser.parse_args()
    checkout: Path = args.checkout
    try:
        if args.command == "plan":
            lock = (checkout / "deploy/prod.lock").read_text(encoding="utf-8")
            shipped, build = plan(checkout, parse_lock(lock).release)
            result = f"release={json.dumps(shipped)}\nbuild={json.dumps(build)}\n"
        elif args.command == "bake":
            result = bake_override(args.arch)
        elif args.command == "join":
            result = json.dumps(join(json.loads(args.built), head(checkout))) + "\n"
        elif args.command == "request":
            result = request(checkout, json.loads(args.built or "{}")) + "\n"
        else:
            result = compose(checkout, args.env_file)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"release: {error}\n")
    sys.stdout.write(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
