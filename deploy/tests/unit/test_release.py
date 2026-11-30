"""The same CLI used to propose a lock, with synthetic OCI manifests and no registry."""

import hashlib
import json
import os
import subprocess
import sys
import tomllib
from pathlib import Path
from typing import Any

import pytest
from worker import guard

ROOT = Path(__file__).resolve().parents[3]
PROGRAM = ROOT / "deploy/release.py"
NAMES = ("postgres", "migrate", "worker", "edge")
SOURCE = "1" * 40
REPO = "https://github.com/globalens/GlobaLens"
OCI = "application/vnd.oci.image."
ROLE = (
    '# Owner notes\nprimary = "free"\n\n[drill]\nnode = "paid"\nservices = ["cloudflared", "api"]\n'
)


def run(*args: str | Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(PROGRAM), *args],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "PYTHONPATH": str(ROOT / "apps/worker/src")},
    )


def payload(directory: Path, data: bytes, media_type: str) -> dict[str, Any]:
    digest = hashlib.sha256(data).hexdigest()
    path = directory / "blobs/sha256" / digest
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return {"mediaType": media_type, "digest": "sha256:" + digest, "size": len(data)}


def blob(directory: Path, body: dict[str, Any], kind: str) -> dict[str, Any]:
    return payload(directory, json.dumps(body).encode(), OCI + kind + ".v1+json")


def evidence(path: Path, source: str = SOURCE, fault: str = "") -> None:
    metadata = {}
    for name in NAMES:
        image = path / name
        manifests: list[dict[str, Any]] = []
        broken = fault if name == "edge" else ""
        layer = payload(image, bytes(1024), OCI + "layer.v1.tar")
        for arch in ("amd64", "arm64"):
            actual = "amd64" if broken == "wrong-config" else arch
            config = blob(image, {"architecture": actual, "os": "linux"}, "config")
            manifest = blob(
                image,
                {
                    "mediaType": OCI + "manifest.v1+json",
                    "schemaVersion": 2,
                    "config": config,
                    "layers": [layer],
                },
                "manifest",
            )
            if broken == "one-platform" and arch == "arm64":
                continue
            manifests.append({**manifest, "platform": {"os": "linux", "architecture": arch}})
        attestation_config = payload(image, b"{}", "application/vnd.oci.empty.v1+json")
        statement = payload(
            image, b'{"_type":"https://in-toto.io/Statement/v1"}', "application/vnd.in-toto+json"
        )
        subject_ref = {key: manifests[0][key] for key in ("digest", "size", "mediaType")}
        if broken == "wrong-subject-size":
            subject_ref["size"] += 1
        attestation = blob(
            image,
            {
                "mediaType": OCI + "manifest.v1+json",
                "schemaVersion": 2,
                "config": attestation_config,
                "layers": [statement],
                "subject": subject_ref,
            },
            "manifest",
        )
        subject = "sha256:" + "0" * 64 if broken == "outside-subject" else manifests[0]["digest"]
        manifests.append(
            {
                **attestation,
                "platform": {"os": "unknown", "architecture": "unknown"},
                "annotations": {
                    "vnd.docker.reference.type": "attestation-manifest",
                    "vnd.docker.reference.digest": subject,
                },
            }
        )
        annotations = {
            "org.opencontainers.image.source": REPO,
            "org.opencontainers.image.revision": source,
            "org.opencontainers.image.title": name,
        }
        if broken == "wrong-source":
            annotations["org.opencontainers.image.revision"] = "2" * 40
        if broken == "wrong-target":
            annotations["org.opencontainers.image.title"] = "postgres"
        index = blob(
            image,
            {
                "mediaType": OCI + "index.v1+json",
                "schemaVersion": 2,
                "annotations": annotations,
                "manifests": manifests,
            },
            "index",
        )
        tag = f"ghcr.io/globalens/{name}:{source}"
        exported = {
            **index,
            "annotations": {
                "io.containerd.image.name": tag,
                "org.opencontainers.image.ref.name": source,
            },
        }
        if broken == "wrong-layout-tag":
            exported["annotations"]["org.opencontainers.image.ref.name"] = "other"
        if broken == "wrong-layout-root":
            exported["digest"] = manifests[0]["digest"]
        roots = [exported, exported] if broken == "ambiguous-layout" else [exported]
        (image / "index.json").write_text(
            json.dumps({"schemaVersion": 2, "mediaType": OCI + "index.v1+json", "manifests": roots})
        )
        version = "2.0.0" if broken == "unknown-layout" else "1.0.0"
        (image / "oci-layout").write_text(json.dumps({"imageLayoutVersion": version}))
        layer_path = image / "blobs/sha256" / layer["digest"][7:]
        if broken == "missing-layer":
            layer_path.unlink()
        if broken == "truncated-layer":
            layer_path.write_bytes(b"x")
        if broken == "corrupt-layer":
            layer_path.write_bytes(b"x" * layer["size"])
        if broken == "missing-attestation-config":
            (image / "blobs/sha256" / attestation_config["digest"][7:]).unlink()
        if broken == "missing-attestation-payload":
            (image / "blobs/sha256" / statement["digest"][7:]).unlink()
        if broken == "changed-bytes":
            (image / "blobs/sha256" / index["digest"][7:]).write_bytes(b"{}")
        metadata[name] = {
            "containerimage.descriptor": index,
            "containerimage.digest": index["digest"],
            "image.name": f"ghcr.io/globalens/{name}:{source}",
        }
        if broken == "child-digest":
            metadata[name]["containerimage.digest"] = manifests[0]["digest"]
        if broken == "wrong-registry":
            metadata[name]["image.name"] = f"elsewhere.example/{name}:{source}"
    if fault == "missing":
        del metadata["worker"]
    if fault == "extra":
        metadata["unknown-target"] = {}
    (path / "metadata.json").write_text(json.dumps(metadata))


def test_proposals_preserve_owner_fields_and_replay(tmp_path: Path) -> None:
    lock = tmp_path / "prod.lock"
    lock.write_text(ROLE)
    evidence(tmp_path)
    args = ("propose", "--lock", lock, "--source", SOURCE, "--evidence", tmp_path)
    proposed = run(*args)
    assert proposed.returncode == 0, proposed.stderr
    assert proposed.stdout.startswith(ROLE)
    assert lock.read_text() == ROLE
    doc = tomllib.loads(proposed.stdout)
    assert doc["release"] == {"source": SOURCE}
    assert set(doc["images"]) == set(NAMES)
    assert guard.parse_lock(proposed.stdout).drill == guard.parse_lock(ROLE).drill
    assert all(
        doc["images"][name].startswith(f"ghcr.io/globalens/{name}@sha256:") for name in NAMES
    )
    lock.write_text(proposed.stdout)
    assert run(*args).stdout == proposed.stdout
    updated = "2" * 40
    evidence(tmp_path, updated)
    replacement = run("propose", "--lock", lock, "--source", updated, "--evidence", tmp_path)
    assert replacement.returncode == 0, replacement.stderr
    assert replacement.stdout.startswith(ROLE)
    assert tomllib.loads(replacement.stdout)["release"] == {"source": updated}


@pytest.mark.parametrize(
    "fault",
    [
        "wrong-config",
        "one-platform",
        "wrong-source",
        "wrong-target",
        "outside-subject",
        "wrong-subject-size",
        "missing-layer",
        "truncated-layer",
        "corrupt-layer",
        "missing-attestation-config",
        "missing-attestation-payload",
        "changed-bytes",
        "child-digest",
        "wrong-registry",
        "wrong-layout-root",
        "wrong-layout-tag",
        "ambiguous-layout",
        "unknown-layout",
        "missing",
        "extra",
    ],
)
def test_invalid_evidence_outputs_no_proposal(tmp_path: Path, fault: str) -> None:
    lock = tmp_path / "prod.lock"
    lock.write_text(ROLE)
    evidence(tmp_path, fault=fault)
    out = run("propose", "--lock", lock, "--source", SOURCE, "--evidence", tmp_path)
    assert out.returncode != 0
    assert out.stdout == ""
    assert lock.read_text() == ROLE


@pytest.mark.parametrize("change", ["partial", "mutable", "swapped", "source-only", "images-only"])
def test_guard_rejects_an_incomplete_release(tmp_path: Path, change: str) -> None:
    lock = tmp_path / "prod.lock"
    lock.write_text(ROLE)
    evidence(tmp_path)
    proposal = run("propose", "--lock", lock, "--source", SOURCE, "--evidence", tmp_path)
    assert proposal.returncode == 0, proposal.stderr
    doc = tomllib.loads(proposal.stdout)
    images = doc["images"]
    if change == "partial":
        del images["postgres"]
    if change == "mutable":
        images["worker"] = "ghcr.io/globalens/worker:latest"
    if change == "swapped":
        images["edge"] = images["migrate"]
    text = ROLE
    if change != "images-only":
        text += f'\n[release]\nsource = "{SOURCE}"\n'
    if change != "source-only":
        text += "\n[images]\n" + "\n".join(f'{n} = "{ref}"' for n, ref in images.items())
    with pytest.raises(guard.LockError):
        guard.parse_lock(text)


def test_bake_uses_committed_build_inputs_and_keeps_retries_separate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    checkout = tmp_path / "repo"
    checkout.mkdir()
    subprocess.run(["git", "init", "-q", str(checkout)], check=True)
    metrics = checkout / "metrics"
    metrics.mkdir()
    payload = metrics / "one-offs.json"
    payload.write_text("checked-in")
    subprocess.run(["git", "-C", str(checkout), "add", "metrics"], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            str(checkout),
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "-qm",
            "fixture",
        ],
        check=True,
    )
    source = subprocess.check_output(["git", "-C", str(checkout), "rev-parse", "HEAD"], text=True)
    payload.write_text("unsaved change")
    (checkout / "untracked.txt").write_text("local draft")
    tools = tmp_path / "bin"
    tools.mkdir()
    docker = tools / "docker"
    docker.write_text(
        '#!/bin/sh\nset -eu\ntest "$1 $2" = "buildx bake"\n'
        'test "$(cat metrics/one-offs.json)" = "checked-in"\n'
        "test ! -e untracked.txt\ntest ! -e source.tar\n"
        'case "$*" in *--push*) exit 1;; esac\n'
    )
    docker.chmod(0o755)
    monkeypatch.setenv("PATH", str(tools) + os.pathsep + os.environ["PATH"])
    args = ("bake", "--checkout", checkout, "--evidence", tmp_path / "evidence")
    built = run(*args)
    assert built.returncode == 0, built.stderr
    assert built.stdout == source
    failed = run(*args)
    assert failed.returncode and not failed.stdout
