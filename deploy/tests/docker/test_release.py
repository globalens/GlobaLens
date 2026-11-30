"""The actual Compose resolver, with two local Git revisions and no engine or registry calls."""

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
COMPOSE = Path("deploy/compose/node-paid/compose.yaml")


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", *args],
        cwd=repo,
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    ).stdout.strip()


@pytest.mark.parametrize("report_profile", [False, True])
def test_compose_uses_built_recipe_approved_lock_and_only_immutable_images(
    tmp_path: Path, report_profile: bool
) -> None:
    repo = tmp_path / "checkout"
    compose = repo / COMPOSE
    compose.parent.mkdir(parents=True)
    compose.write_bytes((ROOT / COMPOSE).read_bytes())
    report_names = {"report-generate", "report-deliver", "report-observe"}
    if report_profile:
        definition = {
            "image": "${GL_WORKER_IMAGE:?}",
            "profiles": ["reports"],
            "environment": {"GL_PROD_LOCK": "/etc/globalens/deploy/prod.lock"},
            "volumes": ["../..:/etc/globalens/deploy:ro"],
        }
        compose.with_name("reports.yaml").write_text(
            json.dumps({"services": dict.fromkeys(sorted(report_names), definition)})
        )
    lock = repo / "deploy/prod.lock"
    lock.write_bytes((ROOT / "deploy/prod.lock").read_bytes())
    git(repo, "init", "--quiet")
    git(repo, "add", "deploy")
    git(repo, "commit", "-qm", "source fixture")
    source = git(repo, "rev-parse", "HEAD")
    node = tmp_path / "node.env"
    node.write_text(
        "GL_NODE=paid\nGL_NOW_JSON=https://fixture.invalid/now.json\n"
        f"GL_SECRETS_DIR={tmp_path}/secrets\nGL_R2_ACCOUNT_ID={'0' * 32}\n"
        "GL_WORKER_IMAGE=outdated/local:mutable\n"
    )
    command = [
        sys.executable,
        str(ROOT / "deploy/release.py"),
        "compose",
        "--checkout",
        str(repo),
        "--env-file",
        str(node),
    ]
    env = {
        **os.environ,
        "PYTHONPATH": str(ROOT / "apps/worker/src"),
        "GL_EDGE_IMAGE": "outdated/ambient:mutable",
        "COMPOSE_FILE": "unrelated.yaml",
    }

    def render() -> subprocess.CompletedProcess[str]:
        return subprocess.run(command, env=env, capture_output=True, text=True, check=False)

    legacy = render()
    assert legacy.returncode and not legacy.stdout and "pre-image lock" in legacy.stderr
    refs = {
        n: f"ghcr.io/globalens/{n}@sha256:{hashlib.sha256(n.encode()).hexdigest()}"
        for n in ("postgres", "migrate", "worker", "edge")
    }
    lock.write_text(
        'primary = "free"\n[drill]\nnode = "paid"\nservices = ["publish"]\n'
        f'[release]\nsource = "{source}"\n[images]\n'
        + "".join(f'{name} = "{ref}"\n' for name, ref in refs.items())
    )
    # A later checkout contains a different Compose file. Only the source commit's recipe is valid.
    compose.write_text("services: {}\n")
    git(repo, "add", "deploy")
    git(repo, "commit", "-qm", "role change and release fixture")
    rendered = render()
    assert rendered.returncode == 0, rendered.stderr
    services = json.loads(rendered.stdout)["services"]
    expected = {
        name: refs[image]
        for name, image in {
            "postgres": "postgres",
            "migrate": "migrate",
            "poll": "worker",
            "work": "worker",
            "publish": "worker",
            "cloudflared": "edge",
        }.items()
    }
    if report_profile:
        expected.update(dict.fromkeys(report_names, refs["worker"]))
        for name in report_names:
            assert services[name]["profiles"] == ["reports"]
            assert services[name]["volumes"][0]["source"] == str(lock.parent)
    assert {name: spec["image"] for name, spec in services.items()} == expected
    for name in ("poll", "work", "publish", "cloudflared"):
        mounts = [m for m in services[name]["volumes"] if m["target"] == "/etc/globalens/prod.lock"]
        assert len(mounts) == 1 and mounts[0]["source"] == str(lock) and mounts[0]["read_only"]
    assert render().stdout == rendered.stdout
    # The node's next Compose invocation can consume the exact emitted model without a tag lookup.
    rerender = subprocess.run(
        ["docker", "compose", "-f", "-", "config", "--images"],
        input=rendered.stdout,
        capture_output=True,
        text=True,
        check=True,
    )
    assert set(rerender.stdout.splitlines()) == set(refs.values())
    default_services = subprocess.run(
        ["docker", "compose", "-f", "-", "config", "--services"],
        input=rendered.stdout,
        capture_output=True,
        text=True,
        check=True,
    )
    assert set(default_services.stdout.splitlines()) == set(expected) - report_names
    lock.write_text(lock.read_text().replace('primary = "free"', 'primary = "paid"'))
    dirty = render()
    assert (
        dirty.returncode and not dirty.stdout and "differs from the selected commit" in dirty.stderr
    )
