"""Put a fresh system on the paid server and wait until it publishes. Run by rebuild.yml only.

    python -m deploy.rebuild.server          check, erase, install, wait
    python -m deploy.rebuild.server clear    delete the secrets' file; always run last

It erases the server, so it first checks everything that can be checked from outside:

1. The lock names this node primary, stops nothing on it and has a release, and its images can be
   pulled without signing in.
2. If anything has been published, the new server can rebuild its ledger: the backups and the
   journal are read with the server's own keys, all the way (history.py). The database lives on
   the server, so without them this would erase the only ledger. The bucket itself is asked for
   the pointer, because an address typed wrongly also answers "not found". Then a small file is
   written there and read back at the public address, so that both are the same place.
3. OVH offers the system this repository expects, and no other operation is running.

Then:

4. The server's secrets go into one file in a private bucket, behind an address that works for 30
   minutes. The first boot's script holds that address and the file's digest, not the secrets.
5. OVH installs the system and runs that script (deploy/firstboot). This request is sent once. If
   the answer is lost, the run fails and says so, and never sends it again.
6. The run waits for the next public pointer, which only a server that took its secrets, rolled out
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
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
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
ADDRESS_SECONDS = 1800
TASK_SECONDS = 1500.0
# From the request to the first new pass: OVH's work, the first boot, the ledger's return and the
# publisher's first pass, which alone may take 25 minutes (FIRST_PASS in deploy/deployer/deploy.py).
# The workflow's job ends after an hour.
WHOLE_SECONDS = 3120.0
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
    published: Callable[[str], dict[str, Any] | None] = published
    pullable: Callable[[str], bool] = pullable
    sleep: Callable[[float], None] = time.sleep
    clock: Callable[[], float] = time.monotonic
    root: Path = ROOT

    def vps(self, method: str, route: str, body: dict[str, Any] | None = None) -> Any:
        try:
            return self.call(method, f"/vps/{self.service}{route}", body)
        except urllib.error.HTTPError as error:
            raise Unclear(f"OVH answers HTTP {error.code} to {method} {route or '/'}") from None
        except NO_ANSWER:
            raise Unclear(f"OVH gives no answer to {method} {route or '/'}") from None

    # --- 1 to 3: may this run at all ---------------------------------------------------------

    def check(self) -> tuple[str, str]:
        """The release's commit and the ID of the system to install. Changes nothing on the
        server."""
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
        if pointer is not None:
            self.restorable(pointer)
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

    def stored(self, key: str) -> bytes | None:
        """An object of the public bucket, or None only if R2 itself says that it is not there."""
        try:
            return cast(
                "bytes", self.public.get_object(Bucket=PUBLIC_BUCKET, Key=key)["Body"].read()
            )
        except ClientError as error:
            if refusal(error) != "NoSuchKey":
                raise Stop(f"R2 does not say whether {key} exists: {refusal(error)}") from None
            return None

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
        start = "no backup opens" if found.backup is None else f"a backup up to pass {found.backup}"
        say(f"pass {found.seq} is public; {start}, and the journal has the other {found.passes}")

    # --- 4: the secrets ----------------------------------------------------------------------

    def bundle(self) -> bytes:
        data = json.dumps({"v": 1, "secrets": self.secrets, "settings": self.settings}).encode()
        try:
            parse_bundle(data, _sha(data))  # what the server will ask of it
        except BootError as error:
            raise Stop(str(error)) from None
        return data

    def clear(self) -> None:
        """No bundle stays behind, not even one from a run that was killed."""
        clear(self.store)

    def script(self, release: str, image: str, bundle: bytes) -> dict[str, str]:
        key = f"{FOLDER}{uuid.uuid4().hex}.json"
        self.store.put_object(Bucket=BUCKET, Key=key, Body=bundle)
        target = {"Bucket": BUCKET, "Key": key}
        address = self.store.generate_presigned_url("get_object", target, ADDRESS_SECONDS)
        where = json.dumps({"url": address, "sha256": _sha(bundle)})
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

    # --- 5 and 6: once, then watch -----------------------------------------------------------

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
        installation: the old server may have published until it was erased."""
        first: list[int] = []

        def moved() -> bool:
            seq = int((self.published(self.settings["GL_NOW_JSON"]) or {"seq": 0})["seq"])
            if not first:
                first.append(seq)
            return seq > first[0]

        return moved

    def rebuild(self) -> None:
        self.clear()  # first, so that even a run that is refused tidies up after a killed one
        release, image = self.check()
        bundle = self.bundle()
        try:
            body = self.script(release, image, bundle)
            size = len(body["postInstallScript"])
            say(f"installing {SYSTEM}; the first boot's script is {size} characters")
            began = self.clock()
            task = int(self.vps("POST", "/rebuild", body)["id"])
            late = (
                "OVH has not finished: look in its control panel, and do not start this again yet"
            )
            self.wait(TASK_SECONDS, lambda: self.installed(task), late)
            say("the system is installed; waiting for the server to publish")
            late = "the server published nothing: the runbook says where to look"
            self.wait(began + WHOLE_SECONDS - self.clock(), self.newer(), late)
            say("the server publishes")
        finally:
            self.clear()


def say(message: str) -> None:
    print(f"rebuild: {message}", flush=True)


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
    secrets = {name: value for name, value in found.items() if value}
    return Server(
        service=environ["OVH_SERVICE"],
        settings=settings,
        secrets=secrets,
        call=ovh(environ),
        store=bundle_store(environ),
        public=bucket_client(
            settings["GL_R2_ACCOUNT_ID"],
            secrets["r2_cdn_access_key_id"],
            secrets["r2_cdn_secret_access_key"],
        ),
        backups=R2Backups(
            bucket_client(
                settings["GL_R2_ACCOUNT_ID"],
                secrets["r2_exports_read_access_key_id"],
                secrets["r2_exports_read_secret_access_key"],
            )
        ),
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
