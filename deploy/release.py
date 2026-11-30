"""Propose a release lock or resolve an approved checkout's node Compose model. No deployment."""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tarfile
import tomllib
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, cast

from worker.prodlock import COMMIT, DIGEST, IMAGE_PREFIX, IMAGES, LockError, Release, parse_lock

REPOSITORY = "https://github.com/globalens/GlobaLens"
OCI = "application/vnd.oci.image."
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


def record(value: object) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("expected a JSON object")
    return cast("dict[str, Any]", value)


def unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def verify_blob(layout: Path, descriptor: object, captured: bytearray | None = None) -> None:
    """Hash all bytes through a fixed buffer. Only JSON metadata readers request a copy."""
    ref = record(descriptor)
    media, digest, size = ref.get("mediaType"), ref.get("digest"), ref.get("size")
    if (
        not isinstance(media, str)
        or not media
        or not isinstance(digest, str)
        or not DIGEST.fullmatch(digest)
        or type(size) is not int
        or size < 0
    ):
        raise ValueError("invalid OCI blob descriptor")
    path = layout / "blobs/sha256" / digest[7:]
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        if os.fstat(stream.fileno()).st_size != size:
            raise ValueError("OCI blob size does not match its descriptor")
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
            if captured is not None:
                captured.extend(chunk)
    if hasher.hexdigest() != digest[7:]:
        raise ValueError("OCI blob digest does not match its descriptor")


def read_blob(layout: Path, descriptor: object, kind: str) -> dict[str, Any]:
    expected = OCI + kind + ".v1+json"
    if record(descriptor).get("mediaType") != expected:
        raise ValueError(f"invalid OCI {kind} descriptor")
    body = bytearray()
    verify_blob(layout, descriptor, body)
    doc = record(json.loads(body, object_pairs_hook=unique))
    if kind != "config" and (doc.get("mediaType") != expected or doc.get("schemaVersion") != 2):
        raise ValueError(f"invalid OCI {kind} content")
    return doc


def checked_manifest(layout: Path, descriptor: object) -> dict[str, Any]:
    manifest = read_blob(layout, descriptor, "manifest")
    layers = manifest.get("layers")
    if not isinstance(layers, list):
        raise ValueError("OCI image manifest must declare its layers")
    for layer in cast("list[object]", layers):
        verify_blob(layout, layer)
    return manifest


def check_platforms(layout: Path, index: dict[str, Any]) -> None:
    platforms: dict[str, str] = {}
    subjects: set[str] = set()
    manifests = index.get("manifests")
    if not isinstance(manifests, list):
        raise ValueError("index must contain manifests")
    for entry in cast("list[object]", manifests):
        descriptor = record(entry)
        platform = record(descriptor.get("platform"))
        arch = platform.get("architecture")
        if platform == {"os": "unknown", "architecture": "unknown"}:
            annotations = record(descriptor.get("annotations"))
            subject = annotations.get("vnd.docker.reference.digest")
            if (
                annotations.get("vnd.docker.reference.type") != "attestation-manifest"
                or not isinstance(subject, str)
                or not DIGEST.fullmatch(subject)
            ):
                raise ValueError("unrecognized non-runnable index entry")
            manifest = checked_manifest(layout, descriptor)
            verify_blob(layout, manifest.get("config"))
            if "subject" in manifest:
                attached = record(manifest["subject"])
                if (
                    attached.get("digest") != subject
                    or attached.get("mediaType") != OCI + "manifest.v1+json"
                ):
                    raise ValueError("attestation subject disagrees with the index")
                # The matching runnable descriptor is traversed by this same loop.
                verify_blob(layout, attached)
            subjects.add(subject)
            continue
        if (
            platform.get("os") != "linux"
            or arch not in ("amd64", "arm64")
            or arch in platforms
            or platform.get("variant") not in (None, "v1" if arch == "amd64" else "v8")
        ):
            raise ValueError("expected one linux/amd64 and one linux/arm64 image")
        manifest = checked_manifest(layout, descriptor)
        if "subject" in manifest:
            raise ValueError("a runnable node image must not be an attached artifact")
        config = read_blob(layout, manifest.get("config"), "config")
        if config.get("architecture") != arch or config.get("os") != "linux":
            raise ValueError("image configuration contradicts the index platform")
        platforms[arch] = descriptor["digest"]
    if set(platforms) != {"amd64", "arm64"} or not subjects.issubset(platforms.values()):
        raise ValueError("missing architecture or unmatched attestation subject")


def verify_layout_root(layout: Path, descriptor: dict[str, Any], tag: str, source: str) -> None:
    def read_document(name: str) -> dict[str, Any]:
        return record(json.loads((layout / name).read_bytes(), object_pairs_hook=unique))

    if read_document("oci-layout").get("imageLayoutVersion") != "1.0.0":
        raise ValueError("unsupported OCI layout version")
    index = read_document("index.json")
    roots = index.get("manifests")
    if (
        index.get("schemaVersion") != 2
        or index.get("mediaType") != OCI + "index.v1+json"
        or not isinstance(roots, list)
        or len(cast("list[object]", roots)) != 1
    ):
        raise ValueError("the exported layout must have exactly one tagged image root")
    root = record(cast("list[object]", roots)[0])
    if any(root.get(key) != descriptor.get(key) for key in ("digest", "size", "mediaType")):
        raise ValueError("exported OCI root disagrees with the Bake descriptor")
    annotations = record(root.get("annotations"))
    if (
        annotations.get("io.containerd.image.name") != tag
        or annotations.get("org.opencontainers.image.ref.name") != source
    ):
        raise ValueError("exported OCI root carries the wrong image name or revision tag")


def build_release(evidence: Path, source: str) -> Release:
    if not COMMIT.fullmatch(source):
        raise ValueError("supply the full source commit")
    metadata = record(
        json.loads((evidence / "metadata.json").read_bytes(), object_pairs_hook=unique)
    )
    if set(metadata) - {"buildx.build.warnings"} != set(IMAGES):
        raise ValueError("Bake metadata must cover exactly the four node images")
    refs: dict[str, str] = {}
    for name in IMAGES:
        build = record(metadata[name])
        descriptor = record(build.get("containerimage.descriptor"))
        tag = f"{IMAGE_PREFIX}{name}:{source}"
        if build.get("image.name") != tag:
            raise ValueError(f"{name} build output has the wrong repository, name or revision tag")
        if build.get("containerimage.digest") != descriptor.get("digest"):
            raise ValueError(f"{name} Buildx digest disagrees with its descriptor")
        layout = evidence / name
        verify_layout_root(layout, descriptor, tag, source)
        index = read_blob(layout, descriptor, "index")
        if "subject" in index:
            raise ValueError("the node release must be a standalone OCI index")
        annotations = record(index.get("annotations"))
        identity = {"source": REPOSITORY, "revision": source, "title": name}
        for key, value in identity.items():
            if annotations.get("org.opencontainers.image." + key) != value:
                raise ValueError(f"{name} index has the wrong {key}")
        check_platforms(layout, index)
        refs[name] = f"{IMAGE_PREFIX}{name}@{descriptor['digest']}"
    return Release(source, refs)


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


def git(checkout: Path, *args: str) -> bytes:
    return subprocess.run(
        ["git", "-C", str(checkout), *args], check=True, stdout=subprocess.PIPE
    ).stdout


def bake(checkout: Path, evidence: Path) -> str:
    """Export OCI images locally from the committed build inputs only."""
    checkout, evidence = checkout.resolve(), evidence.resolve()
    source = git(checkout, "rev-parse", "--verify", "HEAD^{commit}").decode().strip()
    if not COMMIT.fullmatch(source):
        raise ValueError("the checkout must resolve to a full Git commit")
    # Never mix a partial earlier export with a retry. The proposal reader separately verifies
    # every selected descriptor against the Buildx result.
    evidence.mkdir(mode=0o700)
    with TemporaryDirectory() as directory:
        work = Path(directory) / "worktree"
        work.mkdir()
        archive = Path(directory) / "source.tar"
        subprocess.run(
            [
                "git",
                "-C",
                str(checkout),
                "archive",
                "--format=tar",
                "-o",
                str(archive),
                source,
                "--",
                ".",
                ":(exclude)docs/setup",
                ":(exclude).claude/worktrees",
            ],
            check=True,
        )
        with tarfile.open(archive) as bundle:
            bundle.extractall(work, filter="data")
        subprocess.run(
            [
                "docker",
                "buildx",
                "bake",
                f"--allow=fs.write={evidence}",
                "-f",
                "docker-bake.hcl",
                "-f",
                "deploy/release-bake.hcl",
                "--metadata-file",
                str(evidence / "metadata.json"),
            ],
            cwd=work,
            env={**os.environ, "SOURCE_COMMIT": source, "EVIDENCE_DIR": str(evidence)},
            stdout=sys.stderr,
            check=True,
        )
    return source + "\n"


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
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser(
        "bake", help="export the checkout's committed node images as local OCI layouts"
    )
    build.add_argument("--checkout", required=True, type=Path)
    build.add_argument("--evidence", required=True, type=Path)
    propose = commands.add_parser("propose", help="write a reviewable prod.lock to stdout")
    propose.add_argument("--lock", required=True, type=Path)
    propose.add_argument("--source", required=True)
    propose.add_argument("--evidence", required=True, type=Path)
    render = commands.add_parser("compose", help="write a fully resolved Compose model to stdout")
    render.add_argument("--checkout", required=True, type=Path)
    render.add_argument("--env-file", required=True, type=Path)
    args = parser.parse_args()
    try:
        if args.command == "bake":
            result = bake(args.checkout, args.evidence)
        elif args.command == "propose":
            result = proposal(args.lock.read_text(), build_release(args.evidence, args.source))
        else:
            result = compose(args.checkout, args.env_file)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"release: {error}\n")
    sys.stdout.write(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
