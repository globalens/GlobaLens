#!/usr/bin/env python3
"""The first boot of a GlobaLens node: lock it down, take its secrets once, then install Docker
and the deployer. From there the node follows deploy/prod.lock by itself.

    python3 -I firstboot.py run --node paid --token-file /run/globalens/firstboot.token
    python3 -I firstboot.py install
    python3 -I firstboot.py firewall
    python3 -I firstboot.py check

It runs as root with firewall.nft beside it. The paid VPS launcher installs the approved files
in a release-specific directory (README.md, "Delivery on the paid VPS").

`run`, in this order, every step safe to repeat:

1. **Firewall** (the `firewall` command): writes /etc/nftables.conf from firewall.nft beside this
   file, loads it, and checks the loaded table rule for rule against the same file loaded in a
   throwaway network namespace. Nothing else happens until that check passes: a node whose
   firewall did not load takes no secret. Then nftables.service is enabled, so the table is
   loaded at every boot before the network comes up. A drop-in keeps that service from ever
   clearing the tables of others, which Debian's does when it stops.
2. **Boot-time check.** globalens-firewall-check.service runs the `firewall` command at every
   boot, and a drop-in makes docker.service require it: if the firewall is not the one in the
   repository, Docker does not start, and so no container does.
3. **No SSH.** sshd is disabled and masked. The firewall already drops port 22; this keeps it
   shut if the firewall were ever lost. The node is changed only through CI.
4. **Local secrets.** The four database passwords, generated here and never sent anywhere.
   They are written only when missing, so a second run keeps them.
5. **The one-time token.** Read once from --token-file, which is deleted afterwards whether or
   not it worked. It names an HTTPS address, the SHA-256 of an encrypted bundle holding the
   node's other secrets and its two settings, and the bundle's key. The bundle is fetched,
   checked against the digest, decrypted and written: the secrets one file each, the settings to
   /etc/globalens/node.env for Compose. A node that has finished this step reads no token again.

`install`, also safe to repeat. It needs the network, and tries again when that fails:

1. **Swap.** A 2 GB file, so that a short peak is slow and not fatal.
2. **Docker**, from Docker's own repository, with its signing key checked against the digest
   below and its packages at the versions below. They are held there: a new version is a change
   to this file and a rebuild.
3. **The checkout**, /opt/globalens: a clone of main.
4. **The deployer** installs itself and its timer (deploy/deployer/deploy.py, `bootstrap`), and
   does the rest.

Secrets go to /etc/globalens/secrets: a folder only root may enter, holding files any user may
read. Compose mounts each file into the containers that name it, and those do not run as root;
on the host, the folder keeps everyone but root out (docs/secrets.md).

Nothing printed carries a secret, the token or the token's address (a bearer credential).
Standard library only, on the node's own python3 (3.11 or later): it runs before anything else
is installed.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import contextlib
import hashlib
import http.client
import json
import os
import re
import secrets
import shutil
import ssl
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

PROGRAM = Path(__file__).resolve()
HERE = PROGRAM.parent
FIREWALL = HERE / "firewall.nft"
TABLE = ("inet", "globalens")

NFTABLES_CONF = "etc/nftables.conf"
CHECK_UNIT = "globalens-firewall-check.service"
DOCKER_DROPIN = "etc/systemd/system/docker.service.d/globalens.conf"
NFTABLES_DROPIN = "etc/systemd/system/nftables.service.d/globalens.conf"
NODE_ENV = "etc/globalens/node.env"
SECRETS_DIR = "etc/globalens/secrets"
DONE = "var/lib/globalens/firstboot.json"

NODES = ("paid", "free")
LOCAL_SECRETS = ("postgres_password", "migrator_password", "worker_password", "readonly_password")
# What the bundle may hold, and whether the node can work without it. docs/secrets.md has a row
# for each.
BUNDLE_SECRETS = {
    "healthcheck_url": True,
    # The publisher does not start without the key: with it, a lost database comes back (ADR-0039).
    "backup_key": True,
    "backup_ping_url": True,
    "deploy_ping_url": False,  # without it, nobody hears that a release failed
    "tunnel_token": False,  # nothing is reached from outside before Phase 3
    "r2_analytics_token": False,  # without it, the reports' usage figures stay empty
    **{
        f"r2_{scope}_{field}": True
        for scope in ("raw", "lake_write", "lake_read", "cdn", "exports_read", "exports_write")
        for field in ("access_key_id", "secret_access_key")
    },
}
# Settings that are not secret, and the form each must have. Both are required.
BUNDLE_SETTINGS = {
    "GL_NOW_JSON": re.compile(r"https://[A-Za-z0-9.-]+/[A-Za-z0-9._/-]+"),
    "GL_R2_ACCOUNT_ID": re.compile(r"[0-9a-f]{32}"),
}
SSH_UNITS = ("ssh.socket", "ssh.service")

TOKEN_PREFIX = "glboot1."
BUNDLE_LIMIT = 64 * 1024
FETCH_TIMEOUT = 30.0
RETRY_WAITS = (5.0, 10.0, 20.0, 40.0, 60.0)  # between tries, for a network error or a 5xx
_SECRET_VALUE = re.compile(r"[\x21-\x7e]{1,4096}")  # printable ASCII: no space, no line break
_HEX64 = re.compile(r"[0-9a-f]{64}")
# Python's standard library has no cipher. Debian's ca-certificates, without which no address could
# be fetched, depends on openssl. The key comes in the environment, where only root sees it.
CIPHER = ("openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-md", "sha256", "-pass", "env:GL_KEY")
_PROGRAM_PATH = re.compile(r"/[A-Za-z0-9/._-]+")

REPOSITORY = "https://github.com/globalens/GlobaLens.git"
CHECKOUT = "opt/globalens"
REPORT_INPUT = "etc/globalens/report-input"
SWAP_FILE = "var/lib/globalens/swapfile"
DEBIAN = "trixie"
DOCKER_KEY_URL = "https://download.docker.com/linux/debian/gpg"
DOCKER_KEY_SHA256 = "1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570"
DOCKER_KEY = "etc/apt/keyrings/docker.asc"
DOCKER_SOURCE = "etc/apt/sources.list.d/docker.sources"
DOCKER_PACKAGES = {  # the same versions exist for amd64 and arm64
    "docker-ce": "5:29.10.2-1~debian.13~trixie",
    "docker-ce-cli": "5:29.10.2-1~debian.13~trixie",
    "containerd.io": "2.4.3-1~debian.13~trixie",
    "docker-compose-plugin": "5.8.1-1~debian.13~trixie",
}
# unattended-upgrades: nobody can log in to patch Debian, so it patches itself. Docker is held.
DEBIAN_PACKAGES = ("ca-certificates", "git", "unattended-upgrades")
UPGRADES = "etc/apt/apt.conf.d/60globalens"
UPGRADES_TEXT = """\
// Written by the GlobaLens first boot. A new kernel only counts after a reboot, and nobody else
// would do it. 04:30 is clear of the daily jobs, and the deployer finishes what a reboot cut off.
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
"""

EXIT_FAILED = 1
EXIT_USAGE = 2


class BootError(Exception):
    """A step failed. Its message never carries a secret, the token or the token's address."""


class FetchFailed(Exception):
    """The bundle could not be fetched. `retryable` is False when trying again cannot help."""

    def __init__(self, message: str, *, retryable: bool) -> None:
        super().__init__(message)
        self.retryable = retryable


Runner = Callable[[Sequence[str]], str]
Fetch = Callable[[str], bytes]


def run_command(command: Sequence[str]) -> str:
    """Run a command and return its output. No command here carries a secret."""
    try:
        done = subprocess.run(
            list(command), capture_output=True, text=True, timeout=900, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BootError(f"{command[0]} could not run: {type(error).__name__}") from None
    if done.returncode != 0:
        raise BootError(f"{command[0]} exited with status {done.returncode}")
    return done.stdout


def say(message: str) -> None:
    print(f"firstboot: {message}", flush=True)


# --- files -----------------------------------------------------------------------------------


def write_file(path: Path, text: str, mode: int) -> None:
    """Write `text` to `path` with `mode`, whole or not at all."""
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f".{path.name}.partial")
    with contextlib.suppress(FileNotFoundError):
        partial.unlink()
    descriptor = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as out:
            out.write(text)
            out.flush()
            os.fsync(out.fileno())
        os.chmod(partial, mode)
        os.replace(partial, path)
    except BaseException:
        with contextlib.suppress(FileNotFoundError):
            partial.unlink()
        raise
    folder = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)


def secrets_folder(root: Path) -> Path:
    """The secrets folder, created if missing, and only root's to enter whatever it was."""
    folder = root / SECRETS_DIR
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(folder, 0o700)
    return folder


def write_secret(folder: Path, name: str, value: str) -> None:
    write_file(folder / name, value, 0o444)


# --- the firewall ----------------------------------------------------------------------------


def nftables_conf() -> str:
    """/etc/nftables.conf: firewall.nft with a header saying where it came from."""
    header = (
        "#!/usr/sbin/nft -f\n"
        "# Written by the GlobaLens first boot from deploy/firstboot/firewall.nft at every boot.\n"
        "# Change the repository, not this file: a table that differs from it stops Docker.\n\n"
    )
    return header + FIREWALL.read_text(encoding="utf-8")


def normalize(document: object) -> list[Any]:
    """`nft -j list table` output, without what changes from one load to the next: the
    metainfo entry, object handles and counter values."""

    def strip(value: object) -> Any:
        if isinstance(value, dict):
            stripped: dict[str, Any] = {}
            for key, inner in cast("dict[str, object]", value).items():
                if key == "handle":
                    continue
                if key == "counter" and isinstance(inner, dict):
                    stripped[key] = {"packets": 0, "bytes": 0}
                    continue
                stripped[key] = strip(inner)
            return stripped
        if isinstance(value, list):
            return [strip(inner) for inner in cast("list[object]", value)]
        return value

    if not isinstance(document, dict) or "nftables" not in document:
        raise BootError("nft did not return a ruleset")
    items = cast("list[object]", cast("dict[str, object]", document)["nftables"])
    return [strip(item) for item in items if not _is_metainfo(item)]


def _is_metainfo(item: object) -> bool:
    return isinstance(item, dict) and "metainfo" in cast("dict[str, object]", item)


def _chains(items: list[Any]) -> dict[str, dict[str, Any]]:
    return {item["chain"]["name"]: item["chain"] for item in items if "chain" in item}


def invariants(reference: list[Any]) -> list[str]:
    """What firewall.nft itself must say, whatever else it says: input dropped by default, and
    the metadata address refused to containers."""
    problems: list[str] = []
    chains = _chains(reference)
    entry = chains.get("input")
    if entry is None or entry.get("hook") != "input" or entry.get("policy") != "drop":
        problems.append("firewall.nft has no input chain that drops by default")
    forward = chains.get("forward")
    if forward is None or forward.get("hook") != "forward":
        problems.append("firewall.nft has no forward chain")
    text = json.dumps(reference)
    if "169.254.169.254" not in text:
        problems.append("firewall.nft does not keep containers from the metadata address")
    return problems


def compare(reference: list[Any], live: list[Any] | None) -> list[str]:
    """How the loaded table differs from firewall.nft, as lines a person can act on."""
    if live is None:
        return [f"the table {' '.join(TABLE)} is not loaded"]
    if live == reference:
        return []
    shown = [json.dumps(item, sort_keys=True) for item in reference]
    loaded = [json.dumps(item, sort_keys=True) for item in live]
    problems = [f"the loaded table {' '.join(TABLE)} differs from firewall.nft"]
    problems += [f"  loaded, not in firewall.nft: {line}" for line in loaded if line not in shown]
    problems += [f"  in firewall.nft, not loaded: {line}" for line in shown if line not in loaded]
    if len(problems) == 1:
        problems.append("  the same rules, in another order")
    return problems


def reference_table(runner: Runner) -> list[Any]:
    """firewall.nft as this machine's nft loads it, in a network namespace of its own, so the
    node's own ruleset is not touched."""
    script = 'nft -f "$1" && nft -j list table inet globalens'
    output = runner(["unshare", "--net", "--", "sh", "-c", script, "sh", str(FIREWALL)])
    return normalize(json.loads(output))


def live_table(runner: Runner) -> list[Any] | None:
    try:
        output = runner(["nft", "-j", "list", "table", *TABLE])
    except BootError:
        return None  # nft answers "No such file or directory" for a table that is not there
    return normalize(json.loads(output))


def check(runner: Runner = run_command) -> list[str]:
    """Every way the node's firewall is not the one in this repository; empty if it is."""
    reference = reference_table(runner)
    return invariants(reference) + compare(reference, live_table(runner))


def apply_firewall(root: Path, runner: Runner = run_command) -> None:
    """Write /etc/nftables.conf, load it, and check what was loaded."""
    conf = root / NFTABLES_CONF
    write_file(conf, nftables_conf(), 0o644)
    runner(["nft", "-f", str(conf)])
    problems = check(runner)
    if problems:
        raise BootError("the firewall is not as firewall.nft says:\n" + "\n".join(problems))
    say("firewall loaded and checked: all inbound traffic is denied")


# --- systemd ---------------------------------------------------------------------------------


def systemd_running(root: Path) -> bool:
    """True on a booted system whose manager is systemd (sd_booted)."""
    return root == Path("/") and Path("/run/systemd/system").is_dir()


def systemctl(root: Path, live: bool, *arguments: str) -> list[str]:
    """A systemctl command: against the running manager, or offline on the files under `root`
    (an image or a container with no systemd running)."""
    return ["systemctl", *arguments] if live else ["systemctl", f"--root={root}", *arguments]


def check_unit(program: Path) -> str:
    if not _PROGRAM_PATH.fullmatch(str(program)):
        raise BootError("the checkout's path has characters a unit file cannot hold")
    return (
        "# Written by the GlobaLens first boot (deploy/firstboot/firstboot.py).\n"
        "# At every boot: write the firewall from this checkout, load it and check it. Docker\n"
        "# requires this unit, so no container starts on a node whose firewall is not the one in\n"
        "# the repository.\n"
        "[Unit]\n"
        "Description=GlobaLens: load and check the deny-all-inbound firewall\n"
        "Wants=nftables.service\n"
        "After=nftables.service network-pre.target\n"
        "Before=docker.service\n"
        "\n"
        "[Service]\n"
        "Type=oneshot\n"
        "RemainAfterExit=yes\n"
        f"ExecStart=/usr/bin/python3 -I {program} firewall\n"
        "\n"
        "[Install]\n"
        "WantedBy=multi-user.target\n"
    )


DOCKER_DROPIN_TEXT = (
    "# Written by the GlobaLens first boot: Docker, and so every container, starts only after\n"
    f"# the firewall has been loaded and checked ({CHECK_UNIT}).\n"
    "[Unit]\n"
    f"Requires={CHECK_UNIT}\n"
    f"After={CHECK_UNIT}\n"
)


NFTABLES_DROPIN_TEXT = (
    "# Written by the GlobaLens first boot. Debian restarts this service when it updates the\n"
    "# package, and stopping it would flush every table. Docker's are among them, and nothing\n"
    "# would bring those back: every container would lose its network.\n"
    "[Service]\n"
    "ExecStop=\n"
)


def install_units(root: Path, runner: Runner, live: bool, program: Path) -> None:
    write_file(root / "etc/systemd/system" / CHECK_UNIT, check_unit(program), 0o644)
    write_file(root / DOCKER_DROPIN, DOCKER_DROPIN_TEXT, 0o644)
    write_file(root / NFTABLES_DROPIN, NFTABLES_DROPIN_TEXT, 0o644)
    if live:
        runner(systemctl(root, live, "daemon-reload"))
    runner(systemctl(root, live, "enable", "nftables.service", CHECK_UNIT))
    say(f"{CHECK_UNIT} installed; docker.service requires it")


def shut_ssh(root: Path, runner: Runner, live: bool) -> None:
    if live:
        with contextlib.suppress(BootError):  # not installed: nothing to stop
            runner(systemctl(root, live, "disable", "--now", *SSH_UNITS))
    runner(systemctl(root, live, "mask", *SSH_UNITS))
    say("sshd masked")


# --- settings and local secrets --------------------------------------------------------------


def write_node_env(root: Path, node: str, settings: dict[str, str]) -> None:
    lines = {"GL_NODE": node, "GL_SECRETS_DIR": f"/{SECRETS_DIR}", **settings}
    text = (
        "# Written by the GlobaLens first boot. Compose reads it through deploy/node-compose; the\n"
        "# images are in /var/lib/globalens/images.env, written by the deployer.\n"
        + "".join(f"{name}={value}\n" for name, value in lines.items())
    )
    write_file(root / NODE_ENV, text, 0o644)


def write_local_secrets(root: Path) -> bool:
    """Generate missing database passwords and report whether any were written."""
    folder = secrets_folder(root)
    written = False
    for name in LOCAL_SECRETS:
        if not (folder / name).exists():
            # base64url: no quoting needed in SQL or in a URL (db/migrate.sh refuses others).
            write_secret(folder, name, secrets.token_urlsafe(32))
            written = True
    return written


# --- the one-time token ----------------------------------------------------------------------


@dataclass(frozen=True)
class Token:
    url: str
    sha256: str  # of the bundle as it is stored, encrypted
    key: str

    def __repr__(self) -> str:  # never show the address or the key: they are the credential
        return f"Token(sha256={self.sha256[:12]}…)"


def parse_token(text: str) -> Token:
    """`glboot1.` and the base64url of
    {"url": "https://…", "sha256": "<64 hex>", "key": "<64 hex>"}."""
    text = text.strip()
    if not text.startswith(TOKEN_PREFIX):
        raise BootError("the token is not a GlobaLens first-boot token")
    body = text[len(TOKEN_PREFIX) :]
    try:
        raw = base64.b64decode(body + "=" * (-len(body) % 4), altchars=b"-_", validate=True)
        document: object = json.loads(raw)
    except (binascii.Error, ValueError):
        raise BootError("the token cannot be read") from None
    if not isinstance(document, dict) or set(cast("dict[str, object]", document)) != {
        "url",
        "sha256",
        "key",
    }:
        raise BootError("the token must hold exactly an address, a digest and a key")
    fields = cast("dict[str, object]", document)
    url, digest, key = fields["url"], fields["sha256"], fields["key"]
    if not isinstance(url, str) or not url.startswith("https://") or len(url) > 4096:
        raise BootError("the token's address is not an https:// address")
    if any(character.isspace() for character in url):
        raise BootError("the token's address is not an https:// address")
    if not isinstance(digest, str) or not _HEX64.fullmatch(digest):
        raise BootError("the token's digest is not a SHA-256 in hexadecimal")
    if not isinstance(key, str) or not _HEX64.fullmatch(key):
        raise BootError("the token's key is not 32 bytes in hexadecimal")
    return Token(url=url, sha256=digest, key=key)


def read_token(path: Path) -> str:
    """The token, from a file that only its owner, this user, may read."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        raise BootError(f"no token at {path}") from None
    if not stat.S_ISREG(info.st_mode):
        raise BootError(f"{path} is not a plain file")
    if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) & 0o077:
        raise BootError(f"{path} may be read by others: it must be owned by root, mode 0600")
    return path.read_text(encoding="utf-8")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuses every redirect: the bundle is read from the address the token names."""

    def redirect_request(self, *args: object, **kwargs: object) -> None:
        return None


def _describe(error: BaseException) -> str:
    """A failed request in words that cannot hold the address."""
    reason = getattr(error, "reason", error)
    if isinstance(reason, ssl.SSLCertVerificationError):
        return f"certificate not trusted (verification code {reason.verify_code})"
    if isinstance(reason, OSError) and reason.errno is not None:
        return f"{type(reason).__name__} (errno {reason.errno})"
    return type(reason).__name__


def fetch_https(url: str) -> bytes:
    """GET the bundle over HTTPS, with no proxy and no redirect, up to BUNDLE_LIMIT bytes."""
    if not url.startswith("https://"):
        raise FetchFailed("the address is not https://", retryable=False)
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        _NoRedirect(),
        urllib.request.HTTPSHandler(context=ssl.create_default_context()),
    )
    request = urllib.request.Request(url, headers={"User-Agent": "globalens-firstboot"})
    try:
        with opener.open(request, timeout=FETCH_TIMEOUT) as response:
            data = cast("bytes", response.read(BUNDLE_LIMIT + 1))
    except urllib.error.HTTPError as error:
        # 403 and 404: expired or already spent. 3xx: refused above. Neither gets better.
        raise FetchFailed(f"HTTP {error.code}", retryable=error.code >= 500) from None
    except (OSError, http.client.HTTPException) as error:
        raise FetchFailed(_describe(error), retryable=True) from None
    if len(data) > BUNDLE_LIMIT:
        raise FetchFailed(f"the bundle is larger than {BUNDLE_LIMIT} bytes", retryable=False)
    return data


def redeem(token: Token, fetch: Fetch, sleep: Callable[[float], None]) -> bytes:
    """Fetch the bundle, trying again after a network error or a 5xx (the network may not be
    up yet, or the clock not yet right for TLS, at first boot)."""
    for attempt, wait in enumerate((*RETRY_WAITS, None), start=1):
        try:
            return fetch(token.url)
        except FetchFailed as error:
            if not error.retryable or wait is None:
                tries = "1 try" if attempt == 1 else f"{attempt} tries"
                raise BootError(
                    f"the bundle could not be fetched ({error}) after {tries}"
                ) from None
            say(f"fetching the bundle failed; trying again in {wait:g} s")
            sleep(wait)
    raise AssertionError("unreachable")


@dataclass(frozen=True)
class Bundle:
    secrets: dict[str, str] = field(repr=False)
    settings: dict[str, str]


def _cipher(data: bytes, key: str, *direction: str) -> bytes:
    try:
        done = subprocess.run(
            [*CIPHER, *direction],
            input=data,
            env={**os.environ, "GL_KEY": key},
            capture_output=True,
            timeout=60,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BootError(f"openssl could not run: {type(error).__name__}") from None
    if done.returncode != 0:
        raise BootError(f"openssl exited with status {done.returncode}")
    return done.stdout


def seal(data: bytes, key: str) -> bytes:
    """The bundle as the rebuild stores it. Whoever can read the bucket, and not the token, learns
    nothing from it."""
    return _cipher(data, key)


def unseal(stored: bytes, token: Token) -> bytes:
    """The bundle, if this is the one the token names. The digest comes first: nothing else is
    ever decrypted."""
    if hashlib.sha256(stored).hexdigest() != token.sha256:
        raise BootError("the bundle is not the one the token names (its SHA-256 differs)")
    return _cipher(stored, token.key, "-d")


def parse_bundle(data: bytes) -> Bundle:
    """The bundle's contents, if it holds what it should."""
    try:
        document: object = json.loads(data)
    except ValueError:
        raise BootError("the bundle is not JSON") from None
    if not isinstance(document, dict):
        raise BootError("the bundle is not a JSON object")
    fields = cast("dict[str, object]", document)
    if fields.get("v") != 1 or set(fields) != {"v", "secrets", "settings"}:
        raise BootError('the bundle must be {"v": 1, "secrets": {...}, "settings": {...}}')
    secret_values = _named(fields["secrets"], BUNDLE_SECRETS)
    settings = _named(fields["settings"], dict.fromkeys(BUNDLE_SETTINGS, True))
    for name, value in secret_values.items():
        if not _SECRET_VALUE.fullmatch(value):
            raise BootError(f"the bundle's {name} is not 1 to 4096 printable characters")
    for name, value in settings.items():
        if not BUNDLE_SETTINGS[name].fullmatch(value):
            raise BootError(f"the bundle's {name} does not have the right form")
    return Bundle(secrets=secret_values, settings=settings)


def _named(found: object, known: dict[str, bool]) -> dict[str, str]:
    """A JSON object of text, holding every required name and no unknown one."""
    if not isinstance(found, dict):
        raise BootError("the bundle's secrets and settings must be JSON objects")
    values = cast("dict[str, object]", found)
    if values.keys() - known.keys():
        raise BootError("the bundle contains an unrecognized field")
    missing = sorted(name for name, required in known.items() if required and name not in values)
    if missing:
        raise BootError(f"the bundle lacks {missing}")
    for name, value in values.items():
        if not isinstance(value, str):
            raise BootError(f"the bundle's {name} is not text")
    return cast("dict[str, str]", values)


# --- run -------------------------------------------------------------------------------------


def first_boot(
    node: str,
    token_file: Path,
    *,
    root: Path = Path("/"),
    runner: Runner = run_command,
    fetch: Fetch = fetch_https,
    sleep: Callable[[float], None] = time.sleep,
    live: bool | None = None,
    program: Path = PROGRAM,
) -> None:
    """The `run` command of the module's docstring. `root`, `runner`, `fetch`, `sleep` and `live`
    are replaced in tests."""
    if node not in NODES:
        raise BootError(f"a node is one of {list(NODES)}, not {node!r}")
    live = systemd_running(root) if live is None else live

    apply_firewall(root, runner)
    install_units(root, runner, live, program)
    shut_ssh(root, runner, live)
    made = write_local_secrets(root)
    say(f"database passwords generated: {'the missing ones' if made else 'none'}")

    done = root / DONE
    try:
        if done.exists():
            say("first boot finished before: no token is read")
            return
        token = parse_token(read_token(token_file))
        bundle = parse_bundle(unseal(redeem(token, fetch, sleep), token))
        folder = secrets_folder(root)
        for name, value in sorted(bundle.secrets.items()):
            write_secret(folder, name, value)
        write_node_env(root, node, bundle.settings)
        record = {
            "finished_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "node": node,
            "bundle_sha256": token.sha256,
            "secrets_from_bundle": sorted(bundle.secrets),
        }
        write_file(done, json.dumps(record, indent=2) + "\n", 0o600)
        say("secrets and settings from the bundle written")
    finally:
        with contextlib.suppress(FileNotFoundError):
            token_file.unlink()


# --- install ---------------------------------------------------------------------------------


def patiently(what: str, action: Callable[[], object], sleep: Callable[[float], None]) -> None:
    """Try again after a failure, for steps that need the network. Nobody can log in to repeat
    them by hand."""
    for wait in RETRY_WAITS:
        try:
            action()
            return
        except (BootError, FetchFailed):
            say(f"{what} failed; trying again in {wait:g} s")
            sleep(wait)
    try:
        action()
    except FetchFailed as error:
        raise BootError(f"{what} failed ({error})") from None


def add_swap(root: Path, runner: Runner) -> None:
    swap = root / SWAP_FILE
    if str(swap) not in runner(["swapon", "--show=NAME", "--noheadings"]).split():
        swap.parent.mkdir(parents=True, exist_ok=True)
        runner(["fallocate", "--length", "2G", str(swap)])
        runner(["chmod", "600", str(swap)])
        runner(["mkswap", str(swap)])
        runner(["swapon", str(swap)])
    fstab = root / "etc/fstab"
    entry = f"/{SWAP_FILE} none swap sw 0 0\n"
    mounts = fstab.read_text(encoding="utf-8") if fstab.exists() else ""
    if entry not in mounts:
        write_file(
            fstab, mounts + ("" if mounts.endswith("\n") or not mounts else "\n") + entry, 0o644
        )
    say("2 GB of swap is on")


def install_docker(root: Path, runner: Runner, fetch: Fetch) -> None:
    release = (root / "etc/os-release").read_text(encoding="utf-8")
    if f"VERSION_CODENAME={DEBIAN}" not in release.replace('"', "").splitlines():
        raise BootError(f"the node must run Debian 13 ({DEBIAN})")
    key = fetch(DOCKER_KEY_URL)
    if hashlib.sha256(key).hexdigest() != DOCKER_KEY_SHA256:
        raise BootError("Docker's signing key is not the one this file names")
    write_file(root / DOCKER_KEY, key.decode("ascii"), 0o644)
    source = (
        "Types: deb\n"
        "URIs: https://download.docker.com/linux/debian\n"
        f"Suites: {DEBIAN}\n"
        "Components: stable\n"
        f"Signed-By: /{DOCKER_KEY}\n"
    )
    write_file(root / DOCKER_SOURCE, source, 0o644)
    # Debian's own update timers may be using apt during the first minutes: wait for them.
    apt = ["env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "-o", "DPkg::Lock::Timeout=600"]
    wanted = [*DEBIAN_PACKAGES, *(f"{name}={version}" for name, version in DOCKER_PACKAGES.items())]
    runner([*apt, "update"])
    runner([*apt, "install", "--yes", "--no-install-recommends", *wanted])
    runner(["apt-mark", "hold", *DOCKER_PACKAGES])
    write_file(root / UPGRADES, UPGRADES_TEXT, 0o644)
    say(f"Docker {DOCKER_PACKAGES['docker-ce']} installed and held")


def clone(root: Path, runner: Runner) -> None:
    checkout = root / CHECKOUT
    if checkout.exists():
        return
    partial = checkout.with_name(".globalens.partial")
    shutil.rmtree(partial, ignore_errors=True)
    runner(["git", "clone", "--quiet", REPOSITORY, str(partial)])
    os.replace(partial, checkout)
    say(f"{REPOSITORY} cloned to /{CHECKOUT}")


def install(
    *,
    root: Path = Path("/"),
    runner: Runner = run_command,
    fetch: Fetch = fetch_https,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """The `install` command of the module's docstring."""
    if not (root / DONE).exists():
        raise BootError("`run` has not finished: this node has no secrets yet")
    os.umask(0o022)  # the containers do not run as root, and they read the checkout
    add_swap(root, runner)
    patiently("installing Docker", lambda: install_docker(root, runner, fetch), sleep)
    patiently("cloning the repository", lambda: clone(root, runner), sleep)
    (root / REPORT_INPUT).mkdir(parents=True, exist_ok=True)
    program = str(root / CHECKOUT / "deploy/deployer/deploy.py")
    runner(["python3", "-I", "-B", program, "bootstrap"])
    say("the deployer is installed; it follows deploy/prod.lock from here")


def tell(root: Path, text: str) -> None:
    """One failure to the deployer's monitor, because no deployer is there yet to send it."""
    with contextlib.suppress(OSError, ValueError, http.client.HTTPException):
        url = (root / SECRETS_DIR / "deploy_ping_url").read_text(encoding="utf-8").strip()
        request = urllib.request.Request(f"{url}/fail", data=text.encode(), method="POST")
        with urllib.request.urlopen(request, timeout=FETCH_TIMEOUT):
            pass


def install_or_tell(root: Path = Path("/"), step: Callable[..., None] = install) -> None:
    try:
        step(root=root)
    except Exception as error:
        why = str(error) if isinstance(error, BootError) else type(error).__name__
        tell(root, f"the first boot stopped: {why}")
        raise


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="firstboot.py", description="The first boot of a GlobaLens node."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    run_parser = commands.add_parser("run", help="lock the node down and take its secrets")
    run_parser.add_argument("--node", choices=NODES, required=True)
    run_parser.add_argument("--token-file", type=Path, required=True)
    commands.add_parser("install", help="swap, Docker, the checkout and the deployer")
    commands.add_parser("firewall", help="write, load and check the firewall")
    commands.add_parser("check", help="check the loaded firewall against firewall.nft")
    arguments = parser.parse_args(argv)
    if os.geteuid() != 0:
        print("firstboot: must run as root", file=sys.stderr)
        return EXIT_USAGE
    try:
        if arguments.command == "run":
            first_boot(arguments.node, arguments.token_file)
        elif arguments.command == "install":
            install_or_tell()
        elif arguments.command == "firewall":
            apply_firewall(Path("/"))
        else:
            problems = check()
            if problems:
                print("\n".join(f"firstboot: {line}" for line in problems), file=sys.stderr)
                return EXIT_FAILED
            say("the loaded firewall is the one in firewall.nft")
    except BootError as error:
        print(f"firstboot: {error}", file=sys.stderr)
        return EXIT_FAILED
    return 0


if __name__ == "__main__":
    sys.exit(main())
