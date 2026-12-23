"""Put a fresh system on the paid server and wait until it publishes. Run by rebuild.yml only.

    python -m deploy.rebuild.server          check, erase, install, wait
    python -m deploy.rebuild.server clear    delete the secrets' file; always run last

It erases the server, so it first checks everything that can be checked from outside:

1. These files are those of the newest main: an approval can come days after the start. The lock
   names this node primary, stops nothing on it and has a release, and its images can be pulled
   without signing in.
2. If anything has been published, the new server can rebuild its ledger: the backups and the
   journal are read with the server's own keys, all the way (history.py). The database lives on
   the server, so without them this would erase the only ledger. If there are backups and none
   opens, the key is probably not theirs, and only an explicit word from the owner goes on. The
   bucket itself is asked for the pointer, because an address typed wrongly also answers "not
   found". Then a small file is written there and read back at the public address, so that both are
   the same place. Without a pointer there must be no journal either: a history whose pointer was
   lost is not a first installation.
3. No other server publishes. A run that ends green notes which server it installed. If that was
   another one, or a run has failed since, the site must have been quiet for two quarter hours.
   Otherwise the old server's passes would look like the new one's.
4. OVH offers the system this repository expects, and no other operation is running.

Then:

5. The server's secrets go into one encrypted file in a private bucket, behind an address that
   works for 30 minutes. The first boot's script holds that address, the file's digest and its key,
   not the secrets. No token that can read the bucket can read the file.
6. The note is deleted, and main is looked at once more. OVH installs the system and runs that
   script (deploy/firstboot). This request is sent once. If the answer is lost, the run fails and
   says so, and never sends it again.
7. The run waits for the next public pointer, which only a server that took its secrets, rolled out
   the release, rebuilt its ledger and passed the role guard can write. The file is deleted,
   whatever happened: here, by the workflow's last step if this program was killed, and by the
   bucket itself after a day.

Settings come from the protected environment. The service name, the script and the address are
never printed: this repository's logs are public.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from worker.backup import Backups, R2Backups
from worker.prodlock import LockError, read_lock
from worker.r2 import bucket_client

from deploy.firstboot.firstboot import (
    BUNDLE_SECRETS,
    BUNDLE_SETTINGS,
    TOKEN_PREFIX,
    BootError,
    parse_bundle,
    seal,
)
from deploy.rebuild import history
from deploy.rebuild.contract import SourcePins, render_request

ROOT = Path(__file__).resolve().parents[2]
NODE = "paid"
SYSTEM = "Debian 13"
API = "https://api.us.ovhcloud.com/1.0"
# A bucket of its own: the server keeps keys to the backups in globalens-exports, and none of its
# keys may open the file that holds all of them.
BUCKET = "globalens-boot"
FOLDER = "server/"
PUBLIC_BUCKET = "globalens-cdn"
POINTER = "now.json"
JOURNAL = "journal/"
ADDRESS_SECONDS = 1800
# Which server the last green run installed, as a hash: the name is a secret (docs/secrets.md). It
# is gone while a run installs and after one that failed: nobody knows then which server publishes.
BACKUP_BUCKET = "globalens-exports"
INSTALLED = "server/installed"
QUIET = timedelta(minutes=30)  # a server that publishes does so each quarter hour
# How long everything before the request to OVH may take. Most of it is the journal, and with a
# backup that is a day's worth.
CHECK_SECONDS = 300.0
TASK_SECONDS = 1500.0
# From the request to the first new pass: OVH's work, the first boot, the ledger's return and the
# publisher's first pass, which alone may take 25 minutes (FIRST_PASS in deploy/deployer/deploy.py).
# The job must have time for this and CHECK_SECONDS, and no job here may take more than an hour.
WHOLE_SECONDS = 3000.0
UNFINISHED = ("todo", "doing", "paused", "blocked", "waitingAck")


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Stop(Exception):
    """Why the run ends here, in words that may be public."""


class Unclear(Stop):
    """No usable answer. Before the installation it ends the run; a wait asks again."""


Call = Callable[..., Any]
# What a request can end in without an answer. An answer that breaks off is no OSError.
NO_ANSWER = (OSError, ValueError, http.client.HTTPException)


def ovh(keys: Mapping[str, str]) -> Call:
    """OVH's API, signed as its own client does it: https://github.com/ovh/python-ovh"""

    def call(method: str, route: str, body: dict[str, Any] | None = None) -> Any:
        url = API + route
        data = json.dumps(body) if body is not None else ""
        with urllib.request.urlopen(f"{API}/auth/time", timeout=30) as response:
            now = response.read().decode().strip()
        signed = "+".join(
            [keys["OVH_APPLICATION_SECRET"], keys["OVH_CONSUMER_KEY"], method, url, data, now]
        )
        request = urllib.request.Request(url, data=data.encode() or None, method=method)
        for name, value in {
            "Application": keys["OVH_APPLICATION_KEY"],
            "Consumer": keys["OVH_CONSUMER_KEY"],
            "Timestamp": now,
            # OVH defines this signature with SHA-1, so a scanner's "weak hash" cannot be fixed
            # here. The secret is long and random, and everything travels over TLS.
            "Signature": "$1$" + hashlib.sha1(signed.encode()).hexdigest(),
        }.items():
            request.add_header(f"X-Ovh-{name}", value)
        request.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.loads(response.read() or b"null")

    return call


def published(url: str) -> dict[str, Any] | None:
    """The public pointer, or None if there is none. Anything unclear stops the run."""
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "globalens-rebuild"})
        with urllib.request.urlopen(request, timeout=30) as response:
            return cast("dict[str, Any]", json.loads(response.read(1 << 20)))
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise Unclear(f"the public pointer answers HTTP {error.code}") from None
    except NO_ANSWER:
        raise Unclear("the public pointer cannot be read") from None


def pullable(reference: str) -> bool:
    """Whether anyone may pull this image. GitHub makes a new package private."""
    name, _, digest = reference.removeprefix("ghcr.io/").partition("@")
    kinds = "application/vnd.oci.image.index.v1+json"
    try:
        scope = f"https://ghcr.io/token?scope=repository:{name}:pull"
        with urllib.request.urlopen(scope, timeout=30) as response:
            token = json.loads(response.read())["token"]
        request = urllib.request.Request(f"https://ghcr.io/v2/{name}/manifests/{digest}")
        request.add_header("Authorization", f"Bearer {token}")
        request.add_header("Accept", kinds)
        with urllib.request.urlopen(request, timeout=30):
            return True
    except (*NO_ANSWER, KeyError):
        return False


def commits(root: Path = ROOT) -> tuple[str, str]:
    """The commit of these files, and the newest one of main."""
    found: list[str] = []
    for command in (
        ["rev-parse", "HEAD"],
        ["ls-remote", "--exit-code", "origin", "refs/heads/main"],
    ):
        try:
            done = subprocess.run(
                ["git", "-C", str(root), *command],
                capture_output=True, text=True, timeout=60, check=True,
            )  # fmt: skip
        except (OSError, subprocess.SubprocessError):
            raise Stop("the newest main cannot be read: start a new run") from None
        found.append(done.stdout.split()[0])
    return found[0], found[1]


def refusal(error: Any) -> str:
    """R2's own short word for why, such as AccessDenied."""
    return str(error.response.get("Error", {}).get("Code", "no reason given"))


@dataclass
class Server:
    service: str = field(repr=False)
    settings: dict[str, str]
    secrets: dict[str, str] = field(repr=False)
    call: Call = field(repr=False)
    store: Any = field(repr=False)
    public: Any = field(repr=False)  # the public bucket, with the server's own key
    backups: Backups = field(repr=False)  # and the ledger's backups
    private: Any = field(repr=False)  # their bucket, with the server's own key for writing
    without_backup: bool = False  # the owner's word that the backups may be given up
    commits: Callable[[], tuple[str, str]] = commits
    published: Callable[[str], dict[str, Any] | None] = published
    pullable: Callable[[str], bool] = pullable
    sleep: Callable[[float], None] = time.sleep
    clock: Callable[[], float] = time.monotonic
    today: Callable[[], datetime] = lambda: datetime.now(UTC)
    root: Path = ROOT

    def __post_init__(self) -> None:
        self.began = self.clock()
        self.before = 0  # the number of the last pass before the installation

    def vps(self, method: str, route: str, body: dict[str, Any] | None = None) -> Any:
        try:
            return self.call(method, f"/vps/{self.service}{route}", body)
        except urllib.error.HTTPError as error:
            raise Unclear(f"OVH answers HTTP {error.code} to {method} {route or '/'}") from None
        except NO_ANSWER:
            raise Unclear(f"OVH gives no answer to {method} {route or '/'}") from None

    # --- 1 to 4: may this run at all ---------------------------------------------------------

    def check(self) -> tuple[str, str]:
        """The release's commit and the ID of the system to install. Changes nothing on the
        server."""
        self.current()
        try:
            lock = read_lock(self.root / "deploy/prod.lock")
        except LockError as error:
            raise Stop(str(error)) from None
        if lock.primary != NODE:
            raise Stop(f"the lock names {lock.primary} primary, not {NODE}")
        if lock.drill is not None and lock.drill.node == NODE:
            raise Stop("the lock stops services on this server: remove its [drill] first")
        if lock.release is None:
            raise Stop("the lock has no release: merge the release pull request first")
        closed = [n for n, reference in lock.release.images.items() if not self.pullable(reference)]
        if closed:
            raise Stop(f"not public in GitHub's registry: {', '.join(closed)}")
        pointer = self.pointer()
        if pointer is None:
            self.first()
        else:
            self.restorable(pointer)
            self.alone(pointer)
        if any(self.vps("GET", f"/tasks?state={state}") for state in UNFINISHED):
            raise Stop("OVH is still working on this server")
        systems = {
            image: str(self.vps("GET", f"/images/available/{image}")["name"])
            for image in self.vps("GET", "/images/available")
        }
        found = [image for image, name in systems.items() if name == SYSTEM]
        if len(found) != 1:
            raise Stop(f"OVH offers {sorted(systems.values())}, and {SYSTEM} is needed once")
        return lock.release.source, found[0]

    def current(self) -> None:
        """The lock and the first boot that this run would use are those of today."""
        ours, newest = self.commits()
        if ours != newest:
            raise Stop("main has moved on since this run began: start a new run")

    def in_time(self) -> None:
        """The job must not end while the server still installs."""
        if self.clock() - self.began > CHECK_SECONDS:
            raise Stop(f"the checks took more than {CHECK_SECONDS / 60:.0f} minutes")

    def stored(self, key: str) -> bytes | None:
        """An object of the public bucket, or None only if R2 itself says that it is not there."""
        self.in_time()
        return look(self.public, PUBLIC_BUCKET, key)

    def first(self) -> None:
        """Stop if there is no pointer although something was published."""
        listed = self.public.list_objects_v2(Bucket=PUBLIC_BUCKET, Prefix=JOURNAL, MaxKeys=1)
        if not listed.get("Contents"):
            return
        if not self.without_backup:
            raise Stop(
                f"{POINTER} is missing, but {PUBLIC_BUCKET} has a journal, so this is not the first"
                " installation; the runbook says what to do"
            )
        say(f"{POINTER} is missing and the box is ticked: a new history begins at pass 1")

    def alone(self, pointer: bytes) -> None:
        """Stop if a server that this run does not erase may still publish."""
        self.before = int(json.loads(pointer)["seq"])
        if look(self.private, BACKUP_BUCKET, INSTALLED) == self.mark():
            return
        written = datetime.fromisoformat(json.loads(pointer)["written_at"])
        if self.today() - written < QUIET:
            raise Stop(
                "another server may be publishing: the last green run did not install this one, or"
                " a run has failed since. Stop the server that publishes, wait half an hour, then"
                " start a new run"
            )

    def mark(self) -> bytes:
        return _sha(self.service.encode()).encode()

    def pointer(self) -> bytes | None:
        """The pointer in the bucket, once that is known to be the bucket the public sees."""
        address = self.settings["GL_NOW_JSON"]
        if not address.endswith(f"/{POINTER}"):
            raise Stop(f"GL_NOW_JSON does not end in /{POINTER}")
        found = self.stored(POINTER)
        name = f"rebuild-{uuid.uuid4().hex}.json"
        said = {"rebuild": uuid.uuid4().hex}
        self.public.put_object(Bucket=PUBLIC_BUCKET, Key=name, Body=json.dumps(said).encode())
        try:
            if self.published(address.removesuffix(POINTER) + name) != said:
                raise Stop(f"GL_NOW_JSON is not the public address of {PUBLIC_BUCKET}")
        finally:
            self.public.delete_object(Bucket=PUBLIC_BUCKET, Key=name)
        if found is None and self.published(address) is not None:
            raise Stop(f"the public still sees a {POINTER} that is not in {PUBLIC_BUCKET}")
        return found

    def restorable(self, pointer: bytes) -> None:
        """Stop unless a new server could go on from this pointer."""
        with tempfile.NamedTemporaryFile("w", encoding="ascii") as key:  # age reads it from a file
            key.write(self.secrets["backup_key"] + "\n")
            key.flush()
            try:
                found = history.find(pointer, self.stored, self.backups, Path(key.name))
            except history.Lost as error:
                raise Stop(
                    f"the ledger could not be restored, so it is not erased: {error}"
                ) from None
        if found.backup is None and found.kept != 0 and not self.without_backup:
            raise Stop(
                "there are backups and none can be used, so NODE_BACKUP_KEY may be another key than"
                " theirs; the runbook says how to go on without them"
                if found.kept
                else "the backups cannot be listed"
            )
        start = (
            "no backup can be used"
            if found.backup is None
            else f"a backup up to pass {found.backup}"
        )
        say(f"pass {found.seq} is public; {start}, and the journal has the other {found.passes}")

    # --- 5: the secrets ----------------------------------------------------------------------

    def bundle(self) -> bytes:
        data = json.dumps({"v": 1, "secrets": self.secrets, "settings": self.settings}).encode()
        try:
            parse_bundle(data)  # what the server will ask of it
        except BootError as error:
            raise Stop(str(error)) from None
        return data

    def clear(self) -> None:
        """No bundle stays behind, not even one from a run that was killed."""
        clear(self.store)

    def script(self, release: str, image: str, bundle: bytes) -> dict[str, str]:
        name, key = f"{FOLDER}{uuid.uuid4().hex}", secrets.token_hex(32)
        sealed = seal(bundle, key)
        self.store.put_object(Bucket=BUCKET, Key=name, Body=sealed)
        target = {"Bucket": BUCKET, "Key": name}
        address = self.store.generate_presigned_url("get_object", target, ADDRESS_SECONDS)
        where = json.dumps({"url": address, "sha256": _sha(sealed), "key": key})
        token = TOKEN_PREFIX.encode() + base64.urlsafe_b64encode(where.encode())
        template, program, firewall = (
            (self.root / name).read_bytes()
            for name in (
                "deploy/rebuild/post-install.sh.in",
                "deploy/firstboot/firstboot.py",
                "deploy/firstboot/firewall.nft",
            )
        )
        pins = SourcePins(release, _sha(template), _sha(program), _sha(firewall))
        return render_request(
            image, [image], pins, template, program, firewall, token, _sha(token)
        ).body()

    # --- 6 and 7: once, then watch -----------------------------------------------------------

    def wait(self, seconds: float, done: Callable[[], bool], late: str) -> None:
        deadline = self.clock() + seconds
        while self.clock() <= deadline:
            try:
                if done():
                    return
            except Unclear as error:
                say(f"{error}; asking again")
            except Stop:
                raise
            except Exception as error:  # ending here would take the secrets from a server in need
                say(f"an unexpected {type(error).__name__}; asking again")
            self.sleep(15)
        raise Stop(late)

    def installed(self, task: int) -> bool:
        state = str(self.vps("GET", f"/tasks/{task}")["state"])
        if state in ("error", "cancelled", "blocked", "paused", "waitingAck"):
            raise Stop(f"OVH's reinstallation is in the state {state!r}")
        return state == "done"

    def newer(self) -> Callable[[], bool]:
        """Whether the pointer has moved since the first look. That look comes after the
        installation: the old server may have published until it was erased. An answer below the
        number from before it, such as one wrong "not found", counts for nothing."""
        first: list[int] = []

        def moved() -> bool:
            seq = int((self.published(self.settings["GL_NOW_JSON"]) or {"seq": 0})["seq"])
            if not first:
                first.append(max(seq, self.before))
            return seq > first[0]

        return moved

    def rebuild(self) -> None:
        self.began = self.clock()
        self.clear()  # first, so that even a run that is refused tidies up after a killed one
        release, image = self.check()
        bundle = self.bundle()
        try:
            body = self.script(release, image, bundle)
            size = len(body["postInstallScript"])
            say(f"installing {SYSTEM}; the first boot's script is {size} characters")
            self.in_time()
            self.current()  # here too, so that a run that stops now leaves the note
            self.private.delete_object(Bucket=BACKUP_BUCKET, Key=INSTALLED)
            self.current()
            began = self.clock()
            task = int(self.vps("POST", "/rebuild", body)["id"])
            late = (
                "OVH has not finished: look in its control panel, and do not start this again yet"
            )
            self.wait(TASK_SECONDS, lambda: self.installed(task), late)
            say("the system is installed; waiting for the server to publish")
            late = "the server published nothing: the runbook says where to look"
            self.wait(began + WHOLE_SECONDS - self.clock(), self.newer(), late)
            self.private.put_object(Bucket=BACKUP_BUCKET, Key=INSTALLED, Body=self.mark())
            say("the server publishes")
        finally:
            self.clear()


def say(message: str) -> None:
    print(f"rebuild: {message}", flush=True)


def look(client: Any, bucket: str, key: str) -> bytes | None:
    """An object, or None only if R2 itself says that it is not there."""
    try:
        return cast("bytes", client.get_object(Bucket=bucket, Key=key)["Body"].read())
    except ClientError as error:
        if refusal(error) != "NoSuchKey":
            raise Stop(f"R2 does not say whether {key} exists: {refusal(error)}") from None
        return None


def from_environment(environ: Mapping[str, str]) -> Server:
    """NODE_<NAME> is the bundle's secret <name>. An empty one was not set."""
    needed = [
        "OVH_SERVICE",
        *("OVH_APPLICATION_KEY", "OVH_APPLICATION_SECRET", "OVH_CONSUMER_KEY"),
        *("BUNDLE_KEY_ID", "BUNDLE_KEY_SECRET"),
        *BUNDLE_SETTINGS,
        *(f"NODE_{name.upper()}" for name, required in BUNDLE_SECRETS.items() if required),
    ]
    missing = [name for name in needed if not environ.get(name)]
    if missing:
        raise Stop(f"not set in the environment `server`: {', '.join(missing)}")
    if not re.fullmatch(r"[a-z0-9.-]+", environ["OVH_SERVICE"]):
        raise Stop("OVH_SERVICE is not a service name such as OVH shows it")
    settings = {name: environ[name] for name in BUNDLE_SETTINGS}
    found = {name: environ.get(f"NODE_{name.upper()}", "") for name in BUNDLE_SECRETS}
    given = {name: value for name, value in found.items() if value}

    def bucket(scope: str) -> Any:
        keys = (given[f"r2_{scope}_access_key_id"], given[f"r2_{scope}_secret_access_key"])
        return bucket_client(settings["GL_R2_ACCOUNT_ID"], *keys)

    return Server(
        service=environ["OVH_SERVICE"],
        settings=settings,
        secrets=given,
        call=ovh(environ),
        store=bundle_store(environ),
        public=bucket("cdn"),
        backups=R2Backups(bucket("exports_read")),
        private=bucket("exports_write"),
        without_backup=environ.get("WITHOUT_BACKUP") == "true",
    )


def bundle_store(environ: Mapping[str, str]) -> Any:
    keys = (environ["BUNDLE_KEY_ID"], environ["BUNDLE_KEY_SECRET"])
    return bucket_client(environ["GL_R2_ACCOUNT_ID"], *keys)


def clear(store: Any) -> None:
    listed = store.list_objects_v2(Bucket=BUCKET, Prefix=FOLDER)
    for item in listed.get("Contents", []):
        store.delete_object(Bucket=BUCKET, Key=item["Key"])


def main(arguments: list[str]) -> int:
    try:
        if arguments == ["clear"]:
            clear(bundle_store(os.environ))
        else:
            from_environment(os.environ).rebuild()
    except Stop as error:
        say(str(error))
        return 1
    except ClientError as error:
        say(f"R2 refuses: {refusal(error)}")
        return 1
    except Exception as error:  # its text or a traceback could hold a secret
        say(f"stopped by an unexpected {type(error).__name__}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
