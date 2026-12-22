#!/usr/bin/env python3
"""The node's deployer. A systemd timer starts it every two minutes; it follows deploy/prod.lock.

    deploy.py run         one pass (globalens-deploy.service)
    deploy.py check       can this deployer work on this node? Asked of a new one by the old one
    deploy.py bootstrap   install the deployer and its timer; the first boot calls it once

One pass:

    1. Fetch main and read the lock. No network: go on with the last lock.
    2. Stop what the lock says must not run here: services and timers.
    3. The release that is running is the one in the lock, or the lock's failed before:
       make sure everything is up, and finish.
    4. Make room and pull the new images by digest. Ask the new image's role guard. So far the
       running release has not been touched. No network, no room or a guard that refuses means
       "try again in two minutes".
    5. Switch: check out the release's commit, start PostgreSQL, migrate, start the services.
    6. Watch. Every service must stay up for a minute, and a node that was publishing must
       publish again, which can take a while. If the lock's roles change meanwhile, start over.
    7. It holds: install the release's units and its deployer, and remember it as the good one.
       It does not: write that down, and switch back to the good one.

Two rules to remember. **Roles always come from the newest lock; only the release can go back.**
A bad release therefore cannot undo a planned stop. **A failed release is not tried again until
the lock changes**, so the node does not flap.

The database is never moved back. A release may only add to the schema, and the code before it
keeps working (AGENTS.md, expand/contract), so a migration that succeeded before a start that
failed can stay.

The node keeps one checkout, /opt/globalens, at the commit of the running release, with the
newest lock written over its own deploy/prod.lock. The deployer runs from a copy outside it, so a
broken release cannot break the program that has to undo it. Standard library only, on the
node's own python3. Why not an existing tool: docs/adr/0035-pull-deployer.md.
"""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from collections.abc import Callable, Generator, Sequence
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path
from typing import Any, cast

REPOSITORY = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY / "apps/worker/src"))

from worker.prodlock import Lock, LockError, Release, parse_lock, parse_roles  # noqa: E402

LOCK_FILE = "deploy/prod.lock"
MAIN = "refs/globalens/main"
UNITS = "deploy/systemd"
OWN = "globalens-deploy"
OWN_UNITS = (f"{OWN}.service", f"{OWN}.timer")
PROJECT = "globalens"  # the stack's name in deploy/compose/node-paid/compose.yaml
SOURCE_LABEL = "org.opencontainers.image.source=https://github.com/globalens/GlobaLens"
# What Git writes must survive a power cut, and its housekeeping must not outlive the command: a
# process that systemd kills with this one leaves its lock files behind.
GIT = [
    word
    for setting in ("core.fsync=all", "gc.autoDetach=false", "maintenance.autoDetach=false")
    for word in ("-c", setting)
]
CARRIED = ("deploy/deployer/deploy.py", "apps/worker/src/worker/prodlock.py")

GUARD_REFUSED = 75  # worker.guard.EXIT_REFUSED: not now, ask again
NO_ANSWER = -1  # a command that could not run, or was still running when its time was up
ROOM = 3 * 1024**3  # what four new images may need, with some to spare
TRIES = 3  # a release that was cut off this often (power, a hung engine) counts as failed
STEADY = 60.0  # seconds a service must stay up
PATIENCE = 300.0  # seconds a release has to get there
LOOK_AGAIN = 120.0  # seconds between two looks at the lock during a release
# A publisher that restarts asks R2 about every object of its 24 hours, thousands of them, before
# its first pass is finished.
FIRST_PASS = 1500.0
# On a server that lost its database, the role guard first rebuilds the ledger from the backup and
# the journal: one request for each pass since that backup, or since the first pass without one.
RECOVERY = 2400.0
# While it does, it says so each minute (worker.recovery). A guard that says nothing for this long
# is given up: the nightly backup waits for the same lock, and only for 20 minutes.
SILENCE = 900.0
GUARD = "globalens-guard"  # its container's name
RESTORING = "recovery: "  # how its signs of life begin
# It finishes at least one pass each quarter hour. A node whose last one is younger than two of
# them was publishing.
PUBLISHING = 1800.0


class Later(Exception):
    """Not now. The running release was not touched, or was put back; the next pass asks again."""


class Silent(Later):
    """The role guard gave no answer. After TRIES such passes in a row the release is Broken."""


class Broken(Exception):
    """This release does not work on this node. Its text goes to the monitor: no output, only
    names."""


class RolesChanged(Exception):
    """The lock's roles changed during a roll-out. The pass starts over and obeys them."""


class CommandFailed(Exception):
    def __init__(self, command: Sequence[str], status: int) -> None:
        super().__init__(f"{Path(command[0]).name} {command[1] if command[1:] else ''}".strip())
        self.status = status


Run = Callable[..., str]


def run_command(
    command: Sequence[str],
    *,
    env: dict[str, str] | None = None,
    timeout: float = 600,
    meanwhile: Callable[[], None] = lambda: None,
) -> str:
    """Run a command and return its output. What it writes to stderr goes to the journal. While it
    runs, call `meanwhile` every LOOK_AGAIN seconds."""
    ends = time.monotonic() + timeout
    try:
        child = subprocess.Popen(
            list(command),
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0", **(env or {})},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            text=True,
        )
    except OSError:
        raise CommandFailed(command, NO_ANSWER) from None
    with child:
        try:
            while True:
                left = max(0.0, ends - time.monotonic())
                try:
                    output, _ = child.communicate(timeout=min(LOOK_AGAIN, left))
                    break
                except subprocess.TimeoutExpired:
                    if left <= LOOK_AGAIN:
                        raise CommandFailed(command, NO_ANSWER) from None
                meanwhile()
        except BaseException:
            child.kill()
            raise
    if child.returncode:
        raise CommandFailed(command, child.returncode)
    return output


def ping(url: str, text: str) -> None:
    """Tell the monitor. A monitor that cannot be reached never stops a deployment."""
    request = urllib.request.Request(url, data=text.encode(), method="POST")
    with contextlib.suppress(OSError, ValueError), urllib.request.urlopen(request, timeout=10):
        pass


def write(path: Path, text: str) -> None:
    """Replace a file whole or not at all, even if the power goes. One that is right already is
    left alone, so that a full disk does not stop a pass before it can make room."""
    with contextlib.suppress(FileNotFoundError):
        if path.read_bytes() == text.encode():
            return
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f".{path.name}.partial")
    with partial.open("w", encoding="utf-8") as out:
        out.write(text)
        out.flush()
        os.fsync(out.fileno())
    os.replace(partial, path)


@dataclass
class State:
    """What the deployer remembers between passes, in /var/lib/globalens/deploy.json."""

    good: Release | None = None  # the last release that passed its checks
    failed: str = ""  # the lock (its hash) whose release failed
    reason: str = ""
    trying: str = ""  # the lock being rolled out: still set after a pass that was cut off
    tries: int = 0
    publishing: bool = False  # whether the node published before `trying` began
    publisher: str = ""  # and the publisher's container at that time
    silent: str = ""  # the lock whose role guard gave no answer
    silences: int = 0  # and in how many passes in a row
    units: list[str] = field(default_factory=list[str])  # the unit files installed from a release


@dataclass
class Node:
    """The machine. Every path is under `root`, and tests replace the callables."""

    root: Path = Path("/")
    run: Run = run_command
    ping: Callable[[str, str], None] = ping
    sleep: Callable[[float], None] = time.sleep
    clock: Callable[[], float] = time.monotonic
    free: Callable[[], int] = lambda: shutil.disk_usage("/var/lib").free

    def __post_init__(self) -> None:
        self.tree = self.root / "opt/globalens"
        self.etc = self.root / "etc/globalens"
        self.var = self.root / "var/lib/globalens"
        self.systemd = self.root / "etc/systemd/system"

    # --- small pieces ------------------------------------------------------------------------

    def git(self, *args: str) -> str:
        try:
            return self.run(["git", "-C", str(self.tree), *GIT, *args], timeout=180)
        except CommandFailed as error:
            raise CommandFailed(["git", *args], error.status) from None

    def compose(self, *args: str, **options: Any) -> str:
        return self.run([str(self.tree / "deploy/node-compose"), *args], **options)

    def systemctl(self, *args: str) -> None:
        self.run(["systemctl", *args])

    def setting(self, name: str) -> str:
        for line in (self.etc / "node.env").read_text(encoding="utf-8").splitlines():
            key, _, value = line.partition("=")
            if key == name:
                return value
        raise Later(f"node.env has no {name}")

    def secret(self, name: str) -> str:
        with contextlib.suppress(OSError):
            return (self.etc / "secrets" / name).read_text(encoding="utf-8").strip()
        return ""

    def load(self) -> State:
        try:
            saved = json.loads((self.var / "deploy.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            return State()
        # A newer deployer may have written more than this one knows, and going back must work.
        known: dict[str, Any] = {f.name: saved[f.name] for f in fields(State) if f.name in saved}
        good = saved["good"]
        known["good"] = Release(good["source"], good["images"]) if good else None
        return State(**known)

    def save(self, state: State) -> None:
        write(self.var / "deploy.json", json.dumps(asdict(state), indent=2) + "\n")

    # --- 1. the lock -------------------------------------------------------------------------

    def fetch(self) -> bool:
        """Bring main up to date. Without a leading `+` Git refuses a main whose history was
        rewritten, so an old lock cannot be replayed to this node."""
        try:
            self.git("fetch", "--quiet", "origin", f"refs/heads/main:{MAIN}")
        except CommandFailed:
            return False
        return True

    def newest(self) -> str:
        return self.git("show", f"{MAIN}:{LOCK_FILE}")

    def look_again(self, lock: Lock) -> None:
        """A planned stop does not wait for a roll-out to finish."""
        self.fetch()
        with contextlib.suppress(LockError):  # the next pass reports that one
            if parse_roles(self.newest()) != lock:
                raise RolesChanged

    def obey_newest(self, lock: Lock, state: State) -> None:
        """Obey a planned stop while the role guard works. The guard is not interrupted: a
        restore would begin again. Once it has answered, look_again starts over."""
        self.fetch()
        with contextlib.suppress(LockError, CommandFailed):
            text = self.newest()
            newest = parse_roles(text)
            if newest != lock:
                self.obey(newest, text, state)

    def verify(self, release: Release) -> None:
        """What must be true of a release before anything of it is fetched or run. The lock
        parser has already pinned every image to its repository and digest. Phase 2 adds here:
        each digest carries an attestation signed by images.yml for a commit on main."""
        try:
            self.git("merge-base", "--is-ancestor", release.source, MAIN)
        except CommandFailed:
            raise Broken("its source commit is not on main") from None
        for unit in OWN_UNITS:  # without them, nothing would ever read the lock again
            try:
                self.git("cat-file", "-e", f"{release.source}:{UNITS}/{unit}")
            except CommandFailed:
                raise Broken(f"it has no {unit}") from None

    # --- 2. roles ----------------------------------------------------------------------------

    def containers(self) -> dict[str, dict[str, Any]]:
        """The stack's containers by service, as the engine describes them. Not through Compose:
        it refuses to answer when a pass that was cut off left it a recipe it cannot read."""
        labels = (f"project={PROJECT}", "oneoff=False")
        ours = [w for name in labels for w in ("--filter", f"label=com.docker.compose.{name}")]
        ids = self.run(["docker", "ps", "--all", "--quiet", "--no-trunc", *ours]).split()
        text = self.run(["docker", "inspect", *ids]) if ids else "[]"
        found = cast("list[dict[str, Any]]", json.loads(text))
        return {item["Config"]["Labels"]["com.docker.compose.service"]: item for item in found}

    def stop(self, names: set[str]) -> None:
        """Stop services, the database last. Each has the time its recipe gives it."""
        found = self.containers()
        for group in (names - {"postgres"}, names & {"postgres"}):
            if group:
                self.run(["docker", "stop", *(found[name]["Id"] for name in sorted(group))])

    def services(self, lock: Lock) -> list[str]:
        """The long-running services that the lock lets this node run, PostgreSQL apart."""
        names = set(self.compose("config", "--services").split()) - {"postgres", "migrate"}
        if not self.secret("tunnel_token"):
            names.discard("cloudflared")  # no tunnel until the API needs one (Phase 3)
        return sorted(name for name in names if self.may_run(lock, name))

    def may_run(self, lock: Lock, name: str) -> bool:
        return lock.primary == self.setting("GL_NODE") and name not in self.drilled(lock)

    def drilled(self, lock: Lock) -> frozenset[str]:
        """What a planned stop keeps down on this node."""
        if lock.drill is None or lock.drill.node != self.setting("GL_NODE"):
            return frozenset()
        return lock.drill.services

    def obey(self, lock: Lock, text: str, state: State) -> None:
        """Stop what may not run and put the newest lock where the role guard reads it. This
        comes first and depends on nothing: a release that has to wait never delays a planned
        stop. PostgreSQL stays up on a node that is not primary (it serves nobody by itself)
        unless a drill names it."""
        refused = {
            name
            for name, item in self.containers().items()
            if (item["State"]["Running"] or item["State"]["Restarting"])
            and not self.may_run(lock, name)
            and (name != "postgres" or name in self.drilled(lock))
        }
        if refused:
            say(f"the lock stops {', '.join(sorted(refused))}")
            self.stop(refused)

        for unit, name in self.jobs(state):
            if not self.may_run(lock, name):
                self.systemctl("disable", "--now", "--quiet", unit)
        self.write_lock(text)

    def write_lock(self, text: str) -> None:
        write(self.tree / LOCK_FILE, text)

    def jobs(self, state: State) -> list[tuple[str, str]]:
        """The timers besides the deployer's own, each with the name a drill calls it by."""
        return [
            (unit, unit.removeprefix("globalens-").removesuffix(".timer"))
            for unit in state.units
            if unit.endswith(".timer") and unit != f"{OWN}.timer"
        ]

    def start_timers(self, lock: Lock, state: State) -> None:
        for unit, name in self.jobs(state):
            if self.may_run(lock, name):
                self.systemctl("enable", "--now", "--quiet", unit)

    # --- 4. before anything changes ----------------------------------------------------------

    def prune(self) -> None:
        """Remove our images that no container uses."""
        ours = ("--filter", f"label={SOURCE_LABEL}")
        self.run(["docker", "image", "prune", "--all", "--force", *ours])

    def prepare(self, release: Release, lock: Lock) -> None:
        if self.free() < ROOM:
            self.prune()
            if self.free() < ROOM:
                raise Later("the disk is too full for a new release")
        for reference in release.images.values():
            try:
                self.run(["docker", "pull", "--quiet", reference], timeout=900)
            except CommandFailed:
                raise Later("an image could not be pulled") from None
            self.look_again(lock)

    def remove_guard(self) -> None:
        """Ending the command that started the guard does not end its container. Docker reports no
        error if there is none, so an error means that it is still there, and in the way."""
        try:
            self.run(["docker", "rm", "--force", GUARD])
        except CommandFailed:
            raise Silent from None

    def restoring(self) -> bool:
        """Whether the guard has said since the last look that a restore goes on."""
        logs = f"exec docker logs --since {LOOK_AGAIN:.0f}s {GUARD} 2>&1"
        try:
            return RESTORING in self.run(["sh", "-c", logs])
        except CommandFailed:
            return False

    def ask_guard(self, release: Release, lock: Lock, state: State) -> None:
        """The new image's own role guard, on this node's database and the published now.json. If
        the database was lost, this is also what brings the ledger back (worker.recovery). That
        takes long, so the lock is read again meanwhile, and once more whatever the answer is:
        both going on and going back would start services by the roles from before."""
        try:
            self.remove_guard()  # one that a pass left behind when it was cut off
            try:
                self.run_guard(release, lock, state)
            finally:
                self.remove_guard()
        finally:
            self.look_again(lock)

    def run_guard(self, release: Release, lock: Lock, state: State) -> None:
        guard = ["python", "-m", "worker.guard", "publish", "--", "true"]
        began = heard = self.clock()

        def meanwhile() -> None:
            nonlocal heard
            self.obey_newest(lock, state)
            if self.restoring():
                heard = self.clock()
            elif self.clock() - heard >= SILENCE:
                raise Silent

        try:
            self.compose(
                *("run", "--rm", "--name", GUARD, "--no-deps", "-T"),
                *("--entrypoint", "globalens-entrypoint"),
                *("publish", *guard),
                env={"GL_WORKER_IMAGE": release.images["worker"]},
                timeout=RECOVERY,
                meanwhile=meanwhile,
            )
        except CommandFailed as error:
            if error.status == GUARD_REFUSED:
                raise Later("the role guard refuses to start here") from None
            if error.status == NO_ANSWER and heard > began:  # a release is not at fault
                raise Later("the role guard is still restoring the ledger") from None
            if error.status == NO_ANSWER:
                raise Silent from None
            raise Broken("its role guard cannot run") from None

    # --- 5. switching ------------------------------------------------------------------------

    def unlock(self) -> None:
        """A Git that was killed leaves its lock files, and every later Git refuses to work beside
        them. No other Git is at work here: a pass holds the node's own lock."""
        for left in (self.tree / ".git").rglob("*.lock"):
            left.unlink(missing_ok=True)

    def checkout(self, source: str) -> None:
        """This commit's files and no others, whatever an earlier pass left behind. HEAD alone
        proves nothing: Git writes the files first and moves HEAD last."""
        but_the_lock = ("--", ".", f":(exclude){LOCK_FILE}")
        with contextlib.suppress(CommandFailed):
            at = self.git("rev-parse", "HEAD").strip()
            if at == source and not self.git(
                "status", "--porcelain", "--untracked-files=all", *but_the_lock
            ):
                return
        self.unlock()
        (self.tree / ".git/index").unlink(missing_ok=True)  # it may be damaged, too
        self.git("checkout", "--quiet", "--force", "--detach", source)
        self.git("clean", "--quiet", "-ffdx")

    def switch(self, release: Release, lock_text: str) -> None:
        """Point the checkout and the images at a release. The services that the lock refuses
        are stopped by now, so none can start in the moment before the newest lock is back."""
        images = "".join(f"GL_{name.upper()}_IMAGE={ref}\n" for name, ref in release.images.items())
        self.checkout(release.source)
        self.write_lock(lock_text)
        write(self.var / "images.env", images)

    def start(self, lock: Lock) -> None:
        """Bring up what the lock allows. Docker leaves a container alone when nothing about it
        changed, so this is also how a pass repairs a node."""
        services = self.services(lock)
        if services:
            self.compose("up", "--detach", "--no-deps", "--remove-orphans", *services)

    def start_database(self) -> None:
        wait = ("--wait", "--wait-timeout", "180")
        self.compose("up", "--detach", "--no-deps", *wait, "postgres")

    def since_last_pass(self) -> float:
        """Seconds since the publisher last finished a pass; infinite if it never did."""
        query = "select extract(epoch from now() - max(finished_at)) from ingest.publish_pass"
        psql = ("psql", "-XAt", "-U", "postgres", "-d", "globalens", "-c", query)
        try:
            return float(self.compose("exec", "-T", "postgres", *psql).strip() or "inf")
        except CommandFailed:
            return float("inf")

    def publisher(self) -> str:
        return self.containers().get("publish", {}).get("Id", "")

    # --- 6. watching -------------------------------------------------------------------------

    def watch(self, lock: Lock, must_publish: bool) -> None:
        """Return once every service has stayed up for STEADY seconds and, if asked, a pass has
        finished since the start. Give up when they do not stay up for PATIENCE, or when that pass
        is not finished after FIRST_PASS. Go on looking at the lock all the while."""
        wanted = [*self.services(lock), "postgres"]
        began = steady_from = last_steady = looked = self.clock()
        seen: dict[str, tuple[str, str]] = {}
        while True:
            found = self.containers()
            now = self.clock()
            up = {
                name: (found[name]["Id"], found[name]["State"]["StartedAt"])
                for name in wanted
                if name in found and healthy(found[name]["State"])
            }
            if up != seen or len(up) < len(wanted):
                seen, steady_from = up, now
            if now - steady_from >= STEADY:
                if not must_publish or self.since_last_pass() < now - began:
                    return
                last_steady = now
                if now - began >= FIRST_PASS:
                    raise Broken("publish finished no pass")
            elif now - last_steady >= PATIENCE:
                down = sorted(set(wanted) - set(up))
                raise Broken(f"{', '.join(down) if down else 'a service'} did not stay up")
            if now - looked >= LOOK_AGAIN:
                self.look_again(lock)
                looked = now
            self.sleep(5)

    # --- 7. units and the deployer itself -----------------------------------------------------

    def install_units(self, state: State) -> None:
        """Every unit in the checkout's deploy/systemd, and none that a release no longer has.
        The deployer's own two always stay."""
        found = {
            path.name: path.read_text(encoding="utf-8")
            for path in sorted((self.tree / UNITS).glob("globalens-*"))
            if path.suffix in (".service", ".timer")
        }
        gone = set(state.units) - set(found) - set(OWN_UNITS)
        for name in gone:
            if name.endswith(".timer"):
                self.systemctl("disable", "--now", "--quiet", name)
            (self.systemd / name).unlink(missing_ok=True)
        new = {
            name: text
            for name, text in found.items()
            if not (self.systemd / name).exists()
            or (self.systemd / name).read_text(encoding="utf-8") != text
        }
        for name, text in new.items():
            write(self.systemd / name, text)
            (self.systemd / name).chmod(0o644)
        if state.units != list(found):
            state.units = list(found)
            self.save(state)
        if gone or new:
            self.systemctl("daemon-reload")

    def install_deployer(self) -> None:
        """Take over the checkout's deployer: a copy of its files in a folder named after what
        they hold, and one link moved to it."""
        contents = [(name, (self.tree / name).read_bytes()) for name in CARRIED]
        name = hashlib.sha256(b"".join(data for _, data in contents)).hexdigest()[:16]
        home = self.var / "deployer"
        for file, data in contents:
            target = home / name / file
            target.parent.mkdir(parents=True, exist_ok=True)
            write(target, data.decode())
        link = home / ".current.partial"
        link.unlink(missing_ok=True)
        link.symlink_to(name)
        os.replace(link, home / "current")
        for old in home.iterdir():
            if old.name not in (name, "current"):
                shutil.rmtree(old)

    def bootstrap(self) -> None:
        os.umask(0o022)
        state = self.load()
        self.install_deployer()
        self.install_units(state)
        self.systemctl("enable", "--now", "--quiet", f"{OWN}.timer")

    def check(self) -> None:
        """What a new deployer must manage before the old one hands over: read this node's
        state, settings and lock, and resolve the stack."""
        self.load()
        self.services(parse_lock((self.tree / LOCK_FILE).read_text(encoding="utf-8")))

    # --- one pass ----------------------------------------------------------------------------

    def roll_out(self, release: Release, lock: Lock, text: str, key: str, state: State) -> None:
        self.verify(release)
        if state.trying == key and state.tries >= TRIES:
            raise Broken(f"it was cut off {TRIES} times")
        if state.good:
            self.switch(state.good, text)  # a pass that was cut off may have left anything here
        self.prepare(release, lock)
        if state.good:
            self.ask_guard(release, lock, state)
        if not state.trying:  # after a cut, what was true before the first try still counts
            state.publishing = state.good is not None and self.since_last_pass() < PUBLISHING
            state.publisher = self.publisher()

        state.tries = state.tries + 1 if state.trying == key else 1
        state.trying = key
        self.save(state)
        try:
            self.switch(release, text)
            self.start_database()
            self.compose("run", "--rm", "--no-deps", "-T", "migrate")
            self.ask_guard(release, lock, state)
            self.write_lock(text)  # a stop, merged and taken back meanwhile, left its own
            self.start(lock)
            self.watch(lock, state.publishing and self.publisher() != state.publisher)
            new = str(self.tree / CARRIED[0])
            self.run([sys.executable, "-I", "-B", new, "check"])
            self.install_units(state)
            self.start_timers(lock, state)
            self.install_deployer()
        except CommandFailed as error:
            raise Broken(f"`{error}` failed") from None
        except OSError as error:  # the disk filled up, or the release lacks a file
            raise Broken(str(error.strerror)) from None
        state.good, state.trying, state.tries, state.failed, state.reason = release, "", 0, "", ""
        state.silent, state.silences = "", 0
        self.save(state)
        with contextlib.suppress(CommandFailed):
            self.prune()

    def keep(self, lock: Lock, text: str, state: State) -> None:
        """Make sure the good release is what runs."""
        assert state.good is not None
        self.switch(state.good, text)
        self.start_database()
        self.start(lock)
        self.install_units(state)
        self.start_timers(lock, state)

    def go_back(self, lock: Lock, text: str, state: State) -> None:
        if state.good is None:
            self.stop(set(self.containers()) - {"postgres"})
            return
        self.keep(lock, text, state)
        self.watch(lock, must_publish=False)

    def one_pass(self) -> str:
        """Returns what to tell the monitor when all is as the lock says."""
        while True:
            try:
                return self.follow()
            except RolesChanged:
                say("the lock's roles changed; starting over")

    def follow(self) -> str:
        self.unlock()
        fresh = self.fetch()
        text = self.newest()
        lock = parse_roles(text)
        state = self.load()

        self.obey(lock, text, state)
        if lock.primary != self.setting("GL_NODE"):
            said = f"{lock.primary} is primary; nothing runs here"
        elif "postgres" in self.drilled(lock):
            said = "a drill stops the database, so nothing is started"
        else:
            said = self.release(lock, text, state)
        if not fresh:
            raise Later(f"main could not be fetched; {said}")
        return said

    def count_silence(
        self, error: Broken | Later, release: Release, key: str, state: State
    ) -> Broken | Later:
        """What a role guard without an answer means: later, or, too often in a row, broken."""
        if not isinstance(error, Silent):
            state.silent, state.silences = "", 0
            return error
        state.silences = state.silences + 1 if state.silent == key else 1
        state.silent = key
        if state.silences >= TRIES:
            state.silent, state.silences = "", 0
            return Broken(f"its role guard gave no answer {TRIES} times")
        times = f"{state.silences} of {TRIES} times"
        return Later(f"the role guard of {release.source[:7]} gave no answer, {times}")

    def release(self, lock: Lock, text: str, state: State) -> str:
        """Bring the node to the lock's release. `lock` holds the roles alone: they were obeyed
        already, whatever is wrong with the rest of the text."""
        try:
            release = parse_lock(text).release
        except LockError:
            if state.good:
                self.keep(lock, text, state)
            raise
        if release is None:
            return "the lock releases nothing yet"
        key = hashlib.sha256(text.encode()).hexdigest()
        if state.failed not in ("", key):  # another lock: its release may be tried, even the same
            state.failed = state.reason = ""
            self.save(state)

        if release != state.good and key != state.failed:
            say(f"rolling out {release.source[:7]}")
            try:
                self.roll_out(release, lock, text, key, state)
            except (Broken, Later) as caught:
                error = self.count_silence(caught, release, key, state)
                touched, state.trying = bool(state.trying), ""
                if isinstance(error, Broken):
                    state.failed, state.reason = key, f"{release.source[:7]}: {error}"
                state.tries = 0
                self.save(state)
                if touched and (isinstance(error, Broken) or state.good):
                    self.go_back(lock, text, state)
                elif state.good:
                    self.keep(lock, text, state)
                if isinstance(error, Later):
                    raise error from None
        elif state.good:
            if state.trying:  # cut off, and withdrawn since
                state.trying, state.tries = "", 0
                self.save(state)
            self.keep(lock, text, state)
        if key == state.failed:
            kept = f"{state.good.source[:7]} runs" if state.good else "nothing runs"
            raise Broken(f"{state.reason}; {kept}")
        return f"{release.source[:7]} runs"


def healthy(state: dict[str, Any]) -> bool:
    """Running, and passing its health check if it has one."""
    check: dict[str, Any] = state.get("Health") or {"Status": "healthy"}
    return state["Running"] and not state["Restarting"] and check["Status"] == "healthy"


def say(message: str) -> None:
    print(f"deploy: {message}", flush=True)


@contextlib.contextmanager
def alone(path: Path) -> Generator[bool]:
    """True if no other pass and no timer's job is running. The jobs take the same lock shared
    (`flock --shared`), so a release never replaces the database under a backup."""
    with path.open("w") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
        else:
            yield True


def deploy(node: Node) -> int:
    """One pass, and what the monitor hears of it. A success or a failure changes the monitor's
    mind. "Later" is only noted there: if it lasts, the missing success raises the alarm."""
    os.umask(0o022)  # the containers do not run as root, and they read the lock and the recipe
    with alone(node.root / "run/globalens.lock") as mine:
        if not mine:
            say("a deployment or a job is running; next time")
            return 0
        try:
            suffix, text, status = "", node.one_pass(), 0
        except Later as error:
            suffix, text, status = "/log", f"later: {error}", 0
        except (Broken, LockError) as error:
            suffix, text, status = "/fail", str(error), 1
        except CommandFailed as error:
            suffix, text, status = "/fail", f"`{error}` failed", 1
        except Exception as error:  # nobody can log in and look, so say at least what it was
            why = getattr(error, "strerror", None) or type(error).__name__
            suffix, text, status = "/fail", f"the deployer stopped: {why}", 1
        say(text)
        url = node.secret("deploy_ping_url")
        if url:
            node.ping(url + suffix, text)
        return status


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="deploy.py", description="The node's deployer.")
    parser.add_argument("command", choices=["run", "check", "bootstrap"])
    command = cast("str", parser.parse_args(argv).command)
    node = Node()
    if command == "run":
        return deploy(node)
    try:
        node.check() if command == "check" else node.bootstrap()
    except (CommandFailed, Later, LockError, OSError, ValueError) as error:
        say(f"{command}: {error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
