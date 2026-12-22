"""What CI runs to turn a commit on main into a release waiting for approval. No deployment.

    release.py plan      which images this commit needs, which are not in the registry yet, and
                         whether anything that ships changed since the locked release
    release.py bake      the Bake override that builds the missing images for one architecture
    release.py join      one two-architecture image out of the two single ones
    release.py propose   the candidate prod.lock, with the digests the registry serves
    release.py request   open or refresh the one pull request that carries it
    release.py compose   resolve an approved checkout's Compose model

An image is named after its inputs: the tag is a hash of the committed files that go into it
(INPUTS). Files that did not change give the same tag, so the same digest, so a release that only
changes the site restarts nothing on the node. .github/workflows/images.yml runs these in order;
docs/adr/0036-publishing-images.md says why.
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

from worker.prodlock import IMAGE_PREFIX, IMAGES, LockError, Release, parse_lock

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


def references(checkout: Path) -> dict[str, str]:
    """Each image's name in the registry, tagged with a hash of the files it is built from."""
    names: dict[str, str] = {}
    for image, paths in INPUTS.items():
        listing = git(checkout, "ls-tree", "-r", "HEAD", "--", *paths)
        key = hashlib.sha256(image.encode() + b"\0" + listing).hexdigest()[:20]
        names[image] = f"{IMAGE_PREFIX}{image}:inputs-{key}"
    return names


def changed_since(checkout: Path, release: Release | None) -> bool:
    """Whether anything that ships differs between the locked release and this commit."""
    if release is None:
        return True
    spec = [".", *(f":(exclude){path}" for path in NOT_SHIPPED)]
    return bool(git(checkout, "diff", "--name-only", release.source, "HEAD", "--", *spec).strip())


def digest(reference: str, *, call: Run = run) -> str:
    """The digest of the two-architecture index the registry serves under this name, worked out
    from the bytes themselves."""
    raw = call(["docker", "buildx", "imagetools", "inspect", "--raw", reference])
    entries = record(json.loads(raw)).get("manifests")
    if not isinstance(entries, list):
        raise ValueError(f"{reference} is one image, not an index of two architectures")
    found = [
        (platform.get("os"), platform.get("architecture"))
        for platform in (record(record(e).get("platform")) for e in cast("list[object]", entries))
    ]
    if sorted(found) != [("linux", arch) for arch in ARCHITECTURES]:
        raise ValueError(f"{reference} must hold exactly linux/amd64 and linux/arm64")
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def missing(names: dict[str, str], *, call: Run = run) -> list[str]:
    """The images to build. One the registry does not answer for counts as missing: building it
    again costs a few minutes and changes nothing that is already approved."""
    absent: list[str] = []
    for image, reference in names.items():
        try:
            digest(reference, call=call)
        except (subprocess.CalledProcessError, ValueError):
            absent.append(image)
    return absent


def bake_override(names: dict[str, str], arch: str) -> str:
    """docker-bake.hcl's targets for one architecture, sent to the registry under the names
    `join` expects. The label is what links a new package to this repository on GitHub."""
    if arch not in ARCHITECTURES:
        raise ValueError(f"an architecture is one of {ARCHITECTURES}, not {arch!r}")
    targets = {
        image: {
            "platforms": [f"linux/{arch}"],
            "tags": [f"{reference}-{arch}"],
            "labels": {"org.opencontainers.image.source": URL},
            "output": ["type=registry,oci-mediatypes=true"],
        }
        for image, reference in names.items()
    }
    return json.dumps({"target": targets}, indent=2) + "\n"


def join(names: dict[str, str], images: Iterable[str], source: str, *, call: Run = run) -> None:
    for image in images:
        reference = names[image]
        about = {"source": URL, "revision": source, "title": image}
        notes = [f"index:org.opencontainers.image.{key}={value}" for key, value in about.items()]
        call(
            ["docker", "buildx", "imagetools", "create", "--tag", reference]
            + [part for note in notes for part in ("--annotation", note)]
            + [f"{reference}-{arch}" for arch in ARCHITECTURES]
        )
        digest(reference, call=call)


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


def request(checkout: Path, candidate: str, *, call: Run = run) -> str:
    """Put the candidate lock on BRANCH and make sure one pull request carries it.

    The commit is made through GitHub's API on top of main, and the branch moves to it in one
    step, so the pull request never passes through an empty state that would close it."""
    source = head(checkout)
    api = f"repos/{REPOSITORY}/"

    def gh(*args: str, body: object = None) -> str:
        data = None if body is None else json.dumps(body).encode()
        extra = [] if body is None else ["--input", "-"]
        return call(["gh", *args, *extra], stdin=data).decode().strip()

    if gh("api", api + "commits/main", "--jq", ".sha") != source:
        return "main has moved on; its own run proposes the release"
    release = parse_lock(candidate).release
    if release is None or release.source != source:
        raise LockError("the candidate does not release this commit")
    current = (checkout / "deploy/prod.lock").read_text(encoding="utf-8")
    branches = json.loads(gh("api", api + f"git/matching-refs/heads/{BRANCH}"))
    exists = any(entry["ref"] == f"refs/heads/{BRANCH}" for entry in branches)
    title = f"chore(deploy): release {source[:7]}"
    content = {"content": base64.b64encode(candidate.encode()).decode(), "encoding": "base64"}
    blob = gh("api", api + "git/blobs", "--jq", ".sha", body=content)
    entry = {"path": "deploy/prod.lock", "mode": "100644", "type": "blob", "sha": blob}
    base = git(checkout, "rev-parse", "HEAD^{tree}").decode().strip()
    tree = gh("api", api + "git/trees", "--jq", ".sha", body={"base_tree": base, "tree": [entry]})
    commit = gh(
        "api",
        api + "git/commits",
        "--jq",
        ".sha",
        body={"message": title, "tree": tree, "parents": [source]},
    )
    if exists:
        moved = {"sha": commit, "force": True}
        gh("api", "--method", "PATCH", api + f"git/refs/heads/{BRANCH}", body=moved)
    else:
        gh("api", api + "git/refs", body={"ref": f"refs/heads/{BRANCH}", "sha": commit})
    text = description(parse_lock(current).release, release)
    listed = ["--repo", REPOSITORY, "--head", BRANCH, "--base", "main"]
    number = gh("pr", "list", *listed, "--state", "open", "--json", "number", "--jq", ".[].number")
    if number:
        gh("api", "--method", "PATCH", api + f"pulls/{number}", body={"title": title, "body": text})
        return f"refreshed pull request {number}"
    return gh("pr", "create", *listed, "--title", title, "--body", text)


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
    command("join").add_argument("--images", required=True, type=json.loads, metavar="JSON")
    command("propose")
    command("request").add_argument("--candidate", required=True, type=Path)
    command("compose").add_argument("--env-file", required=True, type=Path)
    args = parser.parse_args()
    checkout: Path = args.checkout
    try:
        lock = (checkout / "deploy/prod.lock").read_text(encoding="utf-8")
        if args.command == "plan":
            names = references(checkout)
            changed = changed_since(checkout, parse_lock(lock).release)
            build = missing(names) if changed else []
            result = f"release={json.dumps(changed)}\nbuild={json.dumps(build)}\n"
        elif args.command == "bake":
            result = bake_override(references(checkout), args.arch)
        elif args.command == "join":
            join(references(checkout), args.images, head(checkout))
            result = ""
        elif args.command == "propose":
            digests = {
                image: f"{IMAGE_PREFIX}{image}@{digest(reference)}"
                for image, reference in references(checkout).items()
            }
            result = proposal(lock, Release(head(checkout), digests))
        elif args.command == "request":
            result = request(checkout, args.candidate.read_text(encoding="utf-8")) + "\n"
        else:
            result = compose(checkout, args.env_file)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"release: {error}\n")
    sys.stdout.write(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
