"""The first boot, run for real: as root in a privileged container (firstboot.Dockerfile), with
the real nft, real network namespaces around the node, and a real HTTPS server holding the
bundle. firstboot_lab.py builds the lab and reports; the assertions are here.

Privileged means the container may change its own network stack: nft and the namespaces act on
the container's network namespace only, never on Docker's or this machine's. The container has
no network of its own (--network none); everything it reaches is inside the lab.

These tests need Docker, so they are not part of `mise run check`. They run under
`mise run test` and `mise run test:node`. With Docker down they fail; they never skip.
"""

import json
import subprocess
from pathlib import Path
from typing import Any, cast

import pytest

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
IMAGE = "globalens-firstboot-lab:test"
TUNNEL_TOKEN = "fake-tunnel-token-for-the-lab"  # firstboot_lab.py's
BUNDLE_SECRETS = {
    "tunnel_token",
    "healthcheck_url",
    "backup_key",
    "backup_ping_url",
    *(
        f"r2_{scope}_{field}"
        for scope in ("raw", "lake_write", "lake_read", "cdn", "exports_read", "exports_write")
        for field in ("access_key_id", "secret_access_key")
    ),
}

INBOUND = ["ssh from outside", "published port from outside", "metadata from a container"]
OUTBOUND = ["metadata from the node", "internet from the node", "internet from a container"]


def run(command: list[str], *, timeout: int = 900, stdin: str | None = None) -> Any:
    return subprocess.run(
        command, input=stdin, capture_output=True, encoding="utf-8", timeout=timeout, check=False
    )


@pytest.fixture(scope="module")
def image() -> str:
    if run(["docker", "info"], timeout=30).returncode != 0:
        pytest.fail(
            "Docker is not running, and the first-boot tests need it (start it with "
            "`open -ga Docker`).",
            pytrace=False,
        )
    dockerfile = (HERE / "firstboot.Dockerfile").read_text(encoding="utf-8")
    built = run(["docker", "build", "--progress=plain", "--tag", IMAGE, "-"], stdin=dockerfile)
    assert built.returncode == 0, built.stderr
    return IMAGE


def lab(image: str, scenario: str) -> dict[str, Any]:
    done = run(
        [
            "docker",
            "run",
            "--rm",
            "--privileged",
            "--network",
            "none",
            "--volume",
            f"{ROOT / 'deploy' / 'firstboot'}:/opt/globalens/deploy/firstboot:ro",
            "--volume",
            f"{HERE / 'firstboot_lab.py'}:/lab/firstboot_lab.py:ro",
            image,
            "python3",
            "/lab/firstboot_lab.py",
            scenario,
        ]  # fmt: skip
    )
    assert done.returncode == 0, done.stderr[-4000:]
    return cast("dict[str, Any]", json.loads(done.stdout.splitlines()[-1]))


@pytest.fixture(scope="module")
def booted(image: str) -> dict[str, Any]:
    return lab(image, "boot")


@pytest.fixture(scope="module")
def spent(image: str) -> dict[str, Any]:
    return lab(image, "spent")


def test_before_the_first_boot_every_path_in_the_lab_is_open(booted: dict[str, Any]) -> None:
    # Without this, a closed path after the boot could be a broken lab, not a firewall.
    assert all(booted["before"].values()), booted["before"]


def test_after_it_nothing_comes_in_and_everything_still_goes_out(booted: dict[str, Any]) -> None:
    after = booted["after"]
    assert {path: after[path] for path in INBOUND} == dict.fromkeys(INBOUND, False)
    assert {path: after[path] for path in OUTBOUND} == dict.fromkeys(OUTBOUND, True)


def test_the_first_boot_finishes_and_says_nothing_secret(booted: dict[str, Any]) -> None:
    boot = booted["boot"]
    assert boot["exit"] == 0, boot["err"]
    assert boot["out"].splitlines()[0].endswith("all inbound traffic is denied")
    for text in (boot["out"], boot["err"]):
        assert TUNNEL_TOKEN not in text
        assert "10.9.0.2" not in text  # the bundle's address is the credential
        assert "glboot1." not in text


def test_the_bundle_came_through_the_firewall_once(booted: dict[str, Any]) -> None:
    # Fetched after the firewall was up: replies to the node's own connections still come in.
    assert booted["requests"] == ["/bundle.json"]
    assert booted["files"]["tunnel_token_matches"] is True


def test_the_secrets_are_root_only_on_the_host_and_readable_in_a_container(
    booted: dict[str, Any],
) -> None:
    files = booted["files"]
    assert files["secrets_mode"] == "0o700"
    assert set(files["secrets"]) == {
        "postgres_password",
        "migrator_password",
        "worker_password",
        "readonly_password",
        *BUNDLE_SECRETS,
    }
    for name, found in files["secrets"].items():
        assert found["mode"] == "0o444", name
    assert files["done_mode"] == "0o600"
    assert files["done"]["secrets_from_bundle"] == sorted(BUNDLE_SECRETS)
    assert TUNNEL_TOKEN not in json.dumps(files["done"])
    assert files["token_left"] is False


def test_the_node_is_set_to_load_and_check_its_firewall_at_every_boot(
    booted: dict[str, Any],
) -> None:
    files = booted["files"]
    assert files["enabled"] == {
        "nftables.service": True,
        "globalens-firewall-check.service": True,
    }
    assert files["dropin"] is True
    assert files["masked"] == {"ssh.service": True, "ssh.socket": True}
    assert files["nftables_conf"].startswith("#!/usr/sbin/nft -f\n")
    assert files["nftables_conf"].endswith(
        (ROOT / "deploy" / "firstboot" / "firewall.nft").read_text(encoding="utf-8")
    )
    assert "GL_NODE=paid\n" in files["node_env"]
    assert "GL_NOW_JSON=https://cdn.example/now.json\n" in files["node_env"]
    assert booted["units"]["exit"] == 0, booted["units"]["err"]


def test_the_check_passes_on_the_loaded_firewall(booted: dict[str, Any]) -> None:
    assert booted["check"]["exit"] == 0, booted["check"]["err"]


def test_reloading_the_firewall_leaves_dockers_rules_alone(booted: dict[str, Any]) -> None:
    assert booted["reload"] == {
        "check": 0,
        "other_table_kept": True,
        "published_port_still_closed": True,
    }


@pytest.mark.parametrize(
    ("tampering", "said"),
    [
        ("a rule opens port 22", '"right": 22'),
        ("the input policy is accept", '"policy": "accept"'),
        ("the table is deleted", "is not loaded"),
    ],
)
def test_a_changed_firewall_is_caught_and_restored(
    booted: dict[str, Any], tampering: str, said: str
) -> None:
    found = booted["tampering"][tampering]
    assert found["ssh_open_while_tampered"] is True  # the change was real
    assert found["check"] == 1
    assert said in found["said"]
    assert (found["restored"], found["check_after"], found["ssh_open_after"]) == (0, 0, False)


def test_a_second_run_reads_no_token_and_keeps_the_passwords(booted: dict[str, Any]) -> None:
    rerun = booted["rerun"]
    assert rerun["exit"] == 0, rerun["err"]
    assert "database passwords generated: none" in rerun["out"]
    assert "no token is read" in rerun["out"]
    assert booted["rerun_token_left"] is False
    assert booted["requests"] == ["/bundle.json"]


def test_a_spent_token_leaves_the_node_locked_and_without_the_bundle(
    spent: dict[str, Any],
) -> None:
    assert spent["boot"]["exit"] == 1
    assert "HTTP 404" in spent["boot"]["err"]
    assert spent["requests"] == ["/bundle.json"]  # a spent token is not tried again
    after = spent["after"]
    assert {path: after[path] for path in INBOUND} == dict.fromkeys(INBOUND, False)
    assert spent["check"]["exit"] == 0
    files = spent["files"]
    assert "tunnel_token" not in files["secrets"]
    assert files["done"] is None
    assert files["token_left"] is False


@pytest.mark.parametrize("damage", ["none", "program", "firewall", "token", "guest"])
def test_ovh_post_install_script_in_isolated_guest(image: str, damage: str) -> None:
    """Exercise the actual rendered Bash, with a fixture Python guest and zero network access."""
    import base64
    import hashlib

    from deploy.rebuild.contract import SourcePins, render_request

    def sha(data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

    release = "a" * 40
    template = (ROOT / "deploy/rebuild/post-install.sh.in").read_bytes()
    firewall = (ROOT / "deploy/firstboot/firewall.nft").read_bytes()
    token = b"glboot1." + base64.urlsafe_b64encode(
        json.dumps(
            {"url": "https://fixture.invalid/bundle", "sha256": "b" * 64, "key": "c" * 64}
        ).encode()
    )
    program = f"""import hashlib, os, stat, sys
from pathlib import Path
assert sys.flags.isolated
if sys.argv[1:] == ['install']:
    print('synthetic guest finished')
    sys.exit(0)
assert sys.argv[1:5] == ['run', '--node', 'paid', '--token-file']
token = Path(sys.argv[5])
assert token.stat().st_uid == os.geteuid() and stat.S_IMODE(token.stat().st_mode) == 0o600
assert hashlib.sha256(token.read_bytes()).hexdigest() == '{sha(token)}'
firewall = Path(__file__).with_name('firewall.nft').read_bytes()
assert hashlib.sha256(firewall).hexdigest() == '{sha(firewall)}'
assert Path(__file__).parent.name == '{release}'
print('synthetic guest started')
sys.exit({42 if damage == "guest" else 0})
""".encode()
    pins = SourcePins(release, sha(template), sha(program), sha(firewall))
    script = render_request(
        "fixture", ["fixture"], pins, template, program, firewall, token, sha(token)
    ).body()["postInstallScript"]
    if damage in {"program", "firewall", "token"}:
        # Corrupt an on-guest digest after rendering, before Bash sees the body.
        digest = {"program": sha(program), "firewall": sha(firewall), "token": sha(token)}[damage]
        script = script.replace(digest, "0" * 64)
    # The container has two writable tmpfs mounts and no network, host mount or capabilities.
    # Verify the exit code, cleanup and repeat execution in the same guest filesystem.
    wrapper = """
set -eu
cat > /run/script
for iteration in 1 2; do
    result=0
    bash -vx /run/script || result=$?
    test "$result" -eq "$1"
    test -z "$(find /run -name token -o -name 'globalens-firstboot.*')"
    test -z "$(find /opt -name '.stage.*')"
done
"""
    expected = 0 if damage == "none" else 42 if damage == "guest" else 1
    result = run(
        [
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--tmpfs",
            "/run",
            "--tmpfs",
            "/opt",
            "-i",
            image,
            "bash",
            "-c",
            wrapper,
            "fixture",
            str(expected),
        ],
        stdin=script,
    )
    assert result.returncode == 0
    assert result.stdout.count("synthetic guest started") == (
        2 if damage in {"none", "guest"} else 0
    )
    # `install` follows `run`, and only a `run` that worked.
    assert result.stdout.count("synthetic guest finished") == (2 if damage == "none" else 0)
    for private in (
        token.decode(),
        base64.b64encode(token).decode(),
        "https://fixture.invalid/bundle",
    ):
        assert private not in result.stdout + result.stderr
