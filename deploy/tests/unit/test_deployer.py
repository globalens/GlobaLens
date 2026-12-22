"""The deployer against a real Git repository and a machine made of dictionaries: each thing that
can go wrong with a release, and what runs on the node afterwards.

The rehearsal (deploy/tests/rehearsal) runs the same program with a real engine and systemd.
"""

import errno
import fcntl
import hashlib
import importlib.util
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[3]
PROGRAM = ROOT / "deploy/deployer/deploy.py"
IMAGES = ("postgres", "migrate", "worker", "edge")
MONITOR = "https://monitor.example/ping"
WRITERS = {"poll", "work", "publish"}


def _load() -> Any:
    spec = importlib.util.spec_from_file_location("globalens_deploy", PROGRAM)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


deploy = _load()


class PowerCut(BaseException):
    """The machine stops in the middle of a pass."""


class Machine:
    """The engine, systemd and the clock. An image's name says how it behaves: the tests give
    a release a seed, and list the seeds that misbehave."""

    def __init__(self, root: Path, origin: Path) -> None:
        self.root, self.origin = root, origin
        self.tree = root / "opt/globalens"
        self.now = 1000.0
        self.free = 20 * 1024**3
        self.offline = False
        self.containers: dict[str, dict[str, Any]] = {}
        self.timers: set[str] = set()
        self.pulled: set[str] = set()
        self.migrated: list[str] = []
        self.last_pass: float | None = None
        self.log: list[str] = []
        self.pings: list[tuple[str, str]] = []
        self.guard = 0
        self.guards: list[int] = []  # its answers one by one, before `guard`
        self.asked: list[str] = []  # the worker images whose guard was asked
        self.guard_takes = 0.0  # seconds until it answers
        self.guard_left = False  # whether its container still runs
        self.guards_lock = ""  # what it reads
        self.unremovable = 0  # what `docker rm` ends with
        self.removals = 0
        self.while_removing: Callable[[int], None] = lambda nth: None
        self.restores = False  # whether the guard says that it restores
        self.while_guarding: Callable[[int], None] = lambda nth: None  # two minutes into each
        self.absent: set[str] = set()  # services that get no container
        self.sick: dict[str, dict[str, Any]] = {}  # worker images, and what is wrong with them
        self.crashing: set[str] = set()  # worker images that do not stay up
        self.silent: set[str] = set()  # worker images that never finish a pass
        self.slow: dict[str, float] = {}  # worker images whose first pass takes this long
        self.unmigratable: set[str] = set()
        self.unpullable: set[str] = set()
        self.bad_deployer = False
        self.cut_at = ""  # the power goes when a command holds this text

    # --- what the deployer calls ---

    def run(
        self,
        command: Sequence[str],
        *,
        env: Any = None,
        timeout: float = 0,
        meanwhile: Callable[[], None] = lambda: None,
    ) -> str:
        words = list(command)
        name = Path(words[0]).name
        self.log.append(" ".join([name, *words[1:]]))
        if self.cut_at and self.cut_at in self.log[-1]:
            raise PowerCut
        if name == "git":
            if "fetch" in words and self.offline:
                raise deploy.CommandFailed(command, 128)
            return str(deploy.run_command(command))
        if name == "node-compose":
            if "worker.guard" in words:
                # A container keeps the file it was started with: a new lock replaces the file.
                self.guards_lock = (self.tree / "deploy/prod.lock").read_text()
                self.wait_for_the_guard(meanwhile)
            return self.compose(words[1:], env or {}, command)
        if name == "sh":
            assert words[2] == f"exec docker logs --since 120s {deploy.GUARD} 2>&1"
            assert self.guard_left, "there is no such container"
            return "recovery: 640 journal entries read\n" if self.restores else "guard: hello\n"
        if name == "systemctl":
            if words[1] in ("enable", "disable"):
                unit = words[-1]
                assert words[1] == "disable" or (self.root / "etc/systemd/system" / unit).exists()
                (self.timers.add if words[1] == "enable" else self.timers.discard)(unit)
            return ""
        if words[-1] == "check":
            assert words[0] == sys.executable
            if self.bad_deployer:
                raise deploy.CommandFailed(command, 1)
            return ""
        assert name == "docker"
        return self.docker(words[1:], command)

    def wait_for_the_guard(self, meanwhile: Callable[[], None]) -> None:
        assert not self.guard_left, "docker refuses a second container with that name"
        self.guard_left = True
        nth, ends = len(self.asked) + 1, self.now + self.guard_takes
        if self.guard_takes:
            self.now += 60
            self.while_guarding(nth)
        while self.now + deploy.LOOK_AGAIN < ends:
            self.now += deploy.LOOK_AGAIN
            meanwhile()
        self.now = max(self.now, ends)

    def docker(self, words: list[str], command: Sequence[str]) -> str:
        if words[0] == "pull":
            if words[-1] in self.unpullable or self.offline:
                raise deploy.CommandFailed(command, 1)
            self.pulled.add(words[-1])
        elif words[0] == "ps":
            filters = {w for w in words if w.startswith("label=")}
            assert "--all" in words and filters == {
                "label=com.docker.compose.project=globalens",
                "label=com.docker.compose.oneoff=False",
            }
            return "\n".join(c["Id"] for c in self.containers.values())
        elif words == ["rm", "--force", deploy.GUARD]:
            self.removals += 1
            self.while_removing(self.removals)
            if self.unremovable:
                raise deploy.CommandFailed(command, self.unremovable)
            self.guard_left = False  # no error if there is none
        elif words[0] == "stop":
            for item in self.containers.values():
                if item["Id"] in words:
                    item["State"] |= {"Running": False, "Restarting": False}
        elif words[0] == "inspect":
            self.settle()
            return json.dumps([c for c in self.containers.values() if c["Id"] in words])
        elif words[:2] == ["image", "prune"]:
            assert words[2:] == ["--all", "--force", "--filter", f"label={deploy.SOURCE_LABEL}"]
            self.pulled &= {c["Config"]["Image"] for c in self.containers.values()}
        else:
            raise AssertionError(words)
        return ""

    def compose(self, words: list[str], env: dict[str, str], command: Sequence[str]) -> str:
        settings = (self.root / "var/lib/globalens/images.env").read_text()
        images = dict(line.split("=", 1) for line in settings.split()) | env
        services = (self.tree / "deploy/services").read_text().split()
        needs = self.tree / "deploy/needs"  # what this release's recipe cannot do without
        if needs.exists() and needs.read_text() not in images:
            raise deploy.CommandFailed(command, 1)
        match words[0]:
            case "config":
                return "\n".join([*services, "postgres", "migrate", "cloudflared"])
            case "up":
                self.up([w for w in words if w in [*services, "postgres"]], images)
                if "--remove-orphans" in words:
                    keep = [*services, "postgres"]
                    self.containers = {k: v for k, v in self.containers.items() if k in keep}
            case "exec":
                return "" if self.last_pass is None else str(self.now - self.last_pass)
            case "run" if words[-1] == "migrate":
                assert self.containers["postgres"]["State"]["Running"]
                if images["GL_MIGRATE_IMAGE"] in self.unmigratable:
                    raise deploy.CommandFailed(command, 1)
                self.migrated.append(images["GL_MIGRATE_IMAGE"])
            case "run":
                assert words[-5:] == ["-m", "worker.guard", "publish", "--", "true"]
                assert images["GL_WORKER_IMAGE"] in self.pulled
                self.asked.append(images["GL_WORKER_IMAGE"])
                assert words[words.index("--name") + 1] == deploy.GUARD
                answer = self.guards.pop(0) if self.guards else self.guard
                self.guard_left = answer == deploy.NO_ANSWER  # `--rm` removes one that ended
                if answer:
                    raise deploy.CommandFailed(command, answer)
                lock = deploy.parse_roles(self.guards_lock)
                if lock.drill and lock.drill.node == "paid" and "publish" in lock.drill.services:
                    raise deploy.CommandFailed(command, deploy.GUARD_REFUSED)
            case _:
                raise AssertionError(words)
        return ""

    def up(self, names: list[str], images: dict[str, str]) -> None:
        for name in [n for n in names if n not in self.absent]:
            image = images["GL_POSTGRES_IMAGE" if name == "postgres" else "GL_WORKER_IMAGE"]
            assert image in self.pulled, f"{name} would start an image that was never pulled"
            old = self.containers.get(name)
            if old and old["Config"]["Image"] == image and old["State"]["Running"]:
                continue
            same = old is not None and old["Config"]["Image"] == image
            self.containers[name] = {
                "Id": old["Id"] if old and same else f"{name}-{len(self.log)}",
                "Config": {
                    "Image": image,
                    "Labels": {"com.docker.compose.service": name},
                },
                "State": {"Running": True, "Restarting": False, "StartedAt": str(self.now)},
            }

    def settle(self) -> None:
        for name, item in self.containers.items():
            image = item["Config"]["Image"]
            if not item["State"]["Running"]:
                continue
            item["State"] |= self.sick.get(image, {})
            if image in self.crashing and name != "postgres":
                item["State"]["StartedAt"] = str(self.now)
            elif name == "publish" and image not in self.silent:
                if self.now - float(item["State"]["StartedAt"]) < self.slow.get(image, 0):
                    continue
                self.last_pass = self.now - 1 if self.now > 1001 else None

    def ping(self, url: str, text: str) -> None:
        self.pings.append((url, text))

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    # --- what the tests ask ---

    def node(self) -> Any:
        return deploy.Node(
            root=self.root,
            run=self.run,
            ping=self.ping,
            sleep=self.sleep,
            clock=lambda: self.now,
            free=lambda: self.free,
        )

    def one_pass(self) -> int:
        self.log.clear()
        self.pings.clear()
        self.now += 120
        return int(deploy.deploy(self.node()))

    def running(self) -> set[str]:
        return {name for name, c in self.containers.items() if c["State"]["Running"]}

    def release(self) -> set[str]:
        """The seeds of the images that run."""
        return {
            SEEDS[c["Config"]["Image"]] for c in self.containers.values() if c["State"]["Running"]
        }

    def head(self) -> str:
        return git(self.tree, "rev-parse", "HEAD")

    def state(self) -> dict[str, Any]:
        return dict(json.loads((self.root / "var/lib/globalens/deploy.json").read_text()))


SEEDS: dict[str, str] = {}


def image(name: str, seed: str) -> str:
    ref = f"ghcr.io/globalens/{name}@sha256:{hashlib.sha256((seed + name).encode()).hexdigest()}"
    SEEDS[ref] = seed
    return ref


def git(repo: Path, *args: str) -> str:
    identity = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid"]
    done = subprocess.run(
        ["git", *identity, *args], cwd=repo, check=True, stdout=subprocess.PIPE, text=True
    )
    return done.stdout.strip()


class Main:
    """The repository on GitHub: its main branch."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.mkdir()
        git(path, "init", "--quiet", "--initial-branch=main")
        for name in (*deploy.CARRIED, "deploy/node-compose"):
            self.write(name, (ROOT / name).read_text())
        self.write("deploy/services", "poll work publish")
        self.write("deploy/systemd/globalens-deploy.service", "own service")
        self.write("deploy/systemd/globalens-deploy.timer", "own timer")
        self.write("deploy/systemd/globalens-reports.service", "reports service")
        self.write("deploy/systemd/globalens-reports.timer", "reports timer")
        self.lock_is("")

    def write(self, name: str, text: str) -> None:
        file = self.path / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text)

    def commit(self) -> str:
        git(self.path, "add", "--all")
        git(self.path, "commit", "--quiet", "--allow-empty", "--message", "fixture")
        return git(self.path, "rev-parse", "HEAD")

    def lock_is(self, release: str, roles: str = 'primary = "paid"\n') -> str:
        self.write("deploy/prod.lock", roles + release)
        self.released = release
        return self.commit()

    def roles(self, roles: str) -> None:
        self.lock_is(self.released, roles)

    def release(self, seed: str, source: str = "", **files: str) -> str:
        """Merge a change, then the pull request that releases it."""
        for name, text in files.items():
            self.write(name, text)
        self.write("change.txt", seed)
        source = source or self.commit()
        images = "".join(f'{name} = "{image(name, seed)}"\n' for name in IMAGES)
        self.lock_is(f'[release]\nsource = "{source}"\n[images]\n{images}')
        return source


@pytest.fixture
def main(tmp_path: Path) -> Main:
    return Main(tmp_path / "origin")


@pytest.fixture
def machine(tmp_path: Path, main: Main) -> Machine:
    """A node as its first boot leaves it."""
    root = tmp_path / "node"
    machine = Machine(root, main.path)
    machine.tree.parent.mkdir(parents=True)
    for folder in ("run", "etc/systemd/system", "etc/globalens/secrets"):
        (root / folder).mkdir(parents=True)
    git(tmp_path, "clone", "--quiet", str(main.path), str(machine.tree))
    (root / "etc/globalens/node.env").write_text("GL_NODE=paid\n")
    (root / "etc/globalens/secrets/deploy_ping_url").write_text(MONITOR)
    machine.node().bootstrap()
    return machine


@pytest.fixture
def running(main: Main, machine: Machine) -> str:
    """The node with release one accepted. Returns its commit."""
    source = main.release("one")
    assert machine.one_pass() == 0
    return source


# --- the ordinary path -----------------------------------------------------------------------


def test_a_first_boot_leaves_only_the_deployers_timer(machine: Machine) -> None:
    assert machine.timers == {"globalens-deploy.timer"}
    assert machine.one_pass() == 0
    assert machine.containers == {} and machine.pings == [
        (MONITOR, "the lock releases nothing yet")
    ]


def test_the_first_release_starts_everything_and_then_the_timers(
    main: Main, machine: Machine
) -> None:
    source = main.release("one")
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}
    assert machine.head() == source
    assert machine.timers == {"globalens-deploy.timer", "globalens-reports.timer"}
    assert (machine.tree / "deploy/prod.lock").read_text() == (
        main.path / "deploy/prod.lock"
    ).read_text(), "the guard reads the newest lock, not the one of the release's commit"
    assert machine.pings == [(MONITOR, f"{source[:7]} runs")]
    steps = [line for line in machine.log if "docker pull" in line or "node-compose" in line]
    order = [
        next(i for i, s in enumerate(steps) if key in s)
        for key in (
            "pull",
            "wait-timeout 180 postgres",
            "run --rm --no-deps -T migrate",
            "worker.guard",
            "poll publish work",
        )
    ]
    assert order == sorted(order)


def test_an_update_replaces_the_release_and_a_quiet_pass_changes_nothing(
    main: Main, machine: Machine, running: str
) -> None:
    source = main.release("two")
    assert machine.one_pass() == 0
    assert machine.release() == {"two"} and machine.head() == source
    before = json.dumps(machine.containers)
    assert machine.one_pass() == 0
    assert json.dumps(machine.containers) == before
    assert not any("pull" in line or "daemon-reload" in line for line in machine.log)


def test_containers_can_read_the_recipe_whatever_the_umask(main: Main, machine: Machine) -> None:
    """The services do not run as root, and the lock and the recipe are mounted into them."""
    main.release("one", **{"deploy/recipe": "new in this release"})
    before = os.umask(0o077)
    try:
        assert machine.one_pass() == 0
    finally:
        os.umask(before)
    for name in ("deploy/prod.lock", "deploy/recipe"):
        assert (machine.tree / name).stat().st_mode & 0o444 == 0o444, name


def test_only_what_changed_restarts(main: Main, machine: Machine, running: str) -> None:
    """A release for the site alone has the same four digests and a new commit."""
    ids = {name: c["Id"] for name, c in machine.containers.items()}
    source = main.release("one")
    assert source != running and machine.one_pass() == 0
    assert {name: c["Id"] for name, c in machine.containers.items()} == ids
    assert machine.head() == source


# --- a release that fails --------------------------------------------------------------------


def assert_back_on(machine: Machine, source: str) -> None:
    assert machine.release() == {"one"} and machine.running() == {"postgres", *WRITERS}
    assert machine.head() == source
    assert machine.state()["good"]["source"] == source and not machine.state()["trying"]
    assert machine.timers == {"globalens-deploy.timer", "globalens-reports.timer"}
    url, text = machine.pings[-1]
    assert url == MONITOR + "/fail" and f"{source[:7]} runs" in text


def test_a_migration_that_succeeds_before_a_start_that_fails(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.crashing.add(image("worker", "two"))
    assert machine.one_pass() == 1
    assert_back_on(machine, running)
    assert "did not stay up" in machine.pings[-1][1]
    assert machine.migrated == [image("migrate", "one"), image("migrate", "two")]


def test_a_failed_release_is_left_alone_until_the_lock_changes(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.crashing.add(image("worker", "two"))
    machine.one_pass()
    assert machine.one_pass() == 1
    assert_back_on(machine, running)
    assert not any("pull" in line or "migrate" in line.split() for line in machine.log)
    main.release("three")
    assert machine.one_pass() == 0
    assert machine.release() == {"three"} and machine.state()["failed"] == ""


def test_a_failing_migration_goes_back(main: Main, machine: Machine, running: str) -> None:
    main.release("two")
    machine.unmigratable.add(image("migrate", "two"))
    assert machine.one_pass() == 1
    assert_back_on(machine, running)


def test_a_release_that_runs_but_never_publishes_goes_back(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.silent.add(image("worker", "two"))
    assert machine.one_pass() == 1
    assert_back_on(machine, running)
    assert "publish finished no pass" in machine.pings[-1][1]


def test_between_two_quarter_hours_a_release_must_still_show_that_it_publishes(
    main: Main, machine: Machine, running: str
) -> None:
    """The publisher finishes a pass when a quarter hour has passed, not all the time."""
    main.release("two")
    machine.silent |= {image("worker", "one"), image("worker", "two")}
    machine.now += 14 * 60
    assert machine.one_pass() == 1
    assert "publish finished no pass" in machine.pings[-1][1]


def test_a_first_pass_that_takes_a_quarter_of_an_hour_is_waited_for(
    main: Main, machine: Machine, running: str
) -> None:
    """A publisher that restarts looks up every object of its 24 hours, thousands of them."""
    main.release("two")
    machine.slow[image("worker", "two")] = 15 * 60
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_node_that_was_not_publishing_is_not_asked_to(
    main: Main, machine: Machine, running: str
) -> None:
    """GDELT or R2 was down before the release: that is no reason to refuse the release."""
    machine.silent |= {image("worker", "one"), image("worker", "two")}
    machine.now += 3600
    main.release("two")
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_first_release_that_fails_leaves_only_the_database(main: Main, machine: Machine) -> None:
    main.release("one")
    machine.crashing.add(image("worker", "one"))
    assert machine.one_pass() == 1
    assert machine.running() == {"postgres"}
    assert "nothing runs" in machine.pings[-1][1]


def test_a_source_that_is_not_on_main_is_refused_untouched(
    main: Main, machine: Machine, running: str
) -> None:
    git(main.path, "checkout", "--quiet", "-b", "side")
    side = main.commit()
    git(main.path, "checkout", "--quiet", "main")
    main.release("two", source=side)
    assert machine.one_pass() == 1
    assert "not on main" in machine.pings[-1][1]
    assert machine.release() == {"one"} and image("worker", "two") not in machine.pulled


# --- what a release has to show, and what is left when it cannot ----------------------------------


def test_a_service_without_a_container_fails_the_release(
    main: Main, machine: Machine, running: str
) -> None:
    machine.absent = {"extra"}
    main.release("two", **{"deploy/services": "poll work publish extra"})
    assert machine.one_pass() == 1
    assert "extra did not stay up" in machine.pings[-1][1]
    assert_back_on(machine, running)


@pytest.mark.parametrize(
    "state", [{"Health": {"Status": "unhealthy"}}, {"Health": {"Status": "starting"}},
              {"Restarting": True}]
)  # fmt: skip
def test_a_service_that_runs_but_is_not_well_fails_the_release(
    main: Main, machine: Machine, running: str, state: dict[str, Any]
) -> None:
    machine.sick[image("worker", "two")] = state
    main.release("two")
    assert machine.one_pass() == 1
    assert "did not stay up" in machine.pings[-1][1]
    assert_back_on(machine, running)


def test_the_monitor_is_not_told_that_the_good_release_runs_when_it_does_not(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.crashing |= {image("worker", "one"), image("worker", "two")}
    assert machine.one_pass() == 1
    url, text = machine.pings[-1]
    assert url == MONITOR + "/fail" and "did not stay up" in text and "runs" not in text


def test_a_guard_that_refuses_only_after_the_switch_puts_the_good_release_back(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.guards = [0, deploy.GUARD_REFUSED]
    assert machine.one_pass() == 0
    assert machine.release() == {"one"} and machine.head() == running
    assert machine.pings[-1][0] == MONITOR + "/log" and machine.state()["failed"] == ""


def test_the_good_release_is_watched_after_such_a_refusal_too(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.guards = [0, deploy.GUARD_REFUSED]
    machine.crashing.add(image("worker", "one"))
    assert machine.one_pass() == 1
    url, text = machine.pings[-1]
    assert url == MONITOR + "/fail" and "did not stay up" in text


def test_the_new_images_own_guard_is_asked_before_and_after_the_switch(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.asked.clear()
    assert machine.one_pass() == 0
    assert machine.asked == [image("worker", "two")] * 2


def test_a_guard_that_cannot_run_fails_the_release(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.guard = 125
    assert machine.one_pass() == 1
    assert "its role guard cannot run" in machine.pings[-1][1]
    assert_back_on(machine, running)


def test_going_back_takes_the_failed_releases_units_away(
    main: Main, machine: Machine, running: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    units = machine.root / "etc/systemd/system"
    main.release("two", **{
        "deploy/systemd/globalens-extra.timer": "of the failed release",
        "deploy/systemd/globalens-reports.timer": "changed by the failed release",
    })  # fmt: skip

    def full(node: Any) -> None:
        assert (units / "globalens-extra.timer").exists()
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(deploy.Node, "install_deployer", full)
    assert machine.one_pass() == 1
    assert_back_on(machine, running)
    assert not (units / "globalens-extra.timer").exists()
    assert (units / "globalens-reports.timer").read_text() == "reports timer"


def test_a_planned_stop_also_stops_a_service_that_is_just_restarting(
    main: Main, machine: Machine, running: str
) -> None:
    machine.containers["publish"]["State"] |= {"Running": False, "Restarting": True}
    main.roles(DRILL.format(node="paid", services='"publish"'))
    assert machine.one_pass() == 0
    assert not machine.containers["publish"]["State"]["Restarting"]


def test_a_good_release_removes_the_images_before_it(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    assert machine.one_pass() == 0
    assert image("worker", "one") not in machine.pulled
    assert image("worker", "two") in machine.pulled


def test_a_service_that_a_release_drops_is_gone(main: Main, machine: Machine, running: str) -> None:
    main.release("two", **{"deploy/services": "poll publish"})
    assert machine.one_pass() == 0
    assert set(machine.containers) == {"postgres", "poll", "publish"}


def test_a_release_can_be_tried_again_by_reverting_and_merging_it_again(
    main: Main, machine: Machine, running: str
) -> None:
    one = main.released
    main.release("two")
    two = main.released
    machine.crashing.add(image("worker", "two"))
    assert machine.one_pass() == 1
    machine.crashing.clear()
    main.lock_is(one)
    assert machine.one_pass() == 0
    main.lock_is(two)
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


# --- the deployer updates itself ---------------------------------------------------------------


def deployer_text(machine: Machine) -> str:
    current = machine.root / "var/lib/globalens/deployer/current"
    return (current / deploy.CARRIED[0]).read_text()


def test_the_deployer_takes_over_its_new_version_only_with_a_good_release(
    main: Main, machine: Machine, running: str
) -> None:
    old = deployer_text(machine)
    new = old + "# next\n"
    files = {deploy.CARRIED[0]: new}
    main.release("two", **files)
    machine.crashing.add(image("worker", "two"))
    machine.one_pass()
    assert deployer_text(machine) == old
    main.release("three", **files)
    assert machine.one_pass() == 0
    assert deployer_text(machine) == new
    versions = machine.root / "var/lib/globalens/deployer"
    assert len(list(versions.iterdir())) == 2, "the link and the one it points at"


def test_a_release_whose_deployer_does_not_work_goes_back(
    main: Main, machine: Machine, running: str
) -> None:
    old = deployer_text(machine)
    main.release("two", **{deploy.CARRIED[0]: "syntax error("})
    machine.bad_deployer = True
    assert machine.one_pass() == 1
    assert_back_on(machine, running)
    assert deployer_text(machine) == old


def test_the_installed_copy_runs_alone(machine: Machine, tmp_path: Path) -> None:
    """The unit's command line, on the copy, with the checkout gone."""
    unit = (ROOT / "deploy/systemd/globalens-deploy.service").read_text()
    found = re.search(r"^ExecStart=/usr/bin/python3 (-I -B) /(\S+) run$", unit, re.MULTILINE)
    assert found
    shutil.rmtree(machine.tree)
    program = machine.root / found[2]
    done = subprocess.run([sys.executable, *found[1].split(), program, "--help"], check=False)
    assert done.returncode == 0


def test_an_older_deployer_lives_with_a_newer_ones_memory(
    main: Main, machine: Machine, running: str
) -> None:
    memory = machine.root / "var/lib/globalens/deploy.json"
    newer = json.loads(memory.read_text())
    newer["since"] = 1
    newer["good"]["signed"] = True
    memory.write_text(json.dumps(newer))
    machine.node().check()
    main.roles(DRILL.format(node="paid", services='"publish"'))
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", "poll", "work"}


def test_an_error_nobody_expected_still_reaches_the_monitor(
    main: Main, machine: Machine, running: str
) -> None:
    (machine.root / "var/lib/globalens/deploy.json").write_text('{"good": {"source": ""}}')
    assert machine.one_pass() == 1
    assert machine.pings == [(MONITOR + "/fail", "the deployer stopped: KeyError")]


@pytest.mark.parametrize("unit", ["globalens-deploy.timer", "globalens-deploy.service"])
def test_a_release_without_the_deployers_own_units_is_refused(
    main: Main, machine: Machine, running: str, unit: str
) -> None:
    (main.path / "deploy/systemd" / unit).unlink()
    main.release("two")
    assert machine.one_pass() == 1
    assert unit in machine.pings[-1][1] and image("worker", "two") not in machine.pulled
    assert_back_on(machine, running)
    node = machine.node()  # and whatever else goes wrong, they are never removed
    (machine.tree / "deploy/systemd" / unit).unlink()
    node.install_units(node.load())
    assert (machine.root / "etc/systemd/system" / unit).exists()
    assert "globalens-deploy.timer" in machine.timers


# --- the outside world -------------------------------------------------------------------------


def test_offline_the_node_keeps_what_it_has_and_catches_up(
    main: Main, machine: Machine, running: str
) -> None:
    source = main.release("two")
    machine.offline = True
    machine.containers["poll"]["State"]["Running"] = False
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}, "it still repairs what it has"
    assert machine.release() == {"one"}
    assert machine.pings[-1][0] == MONITOR + "/log", "no success is reported"
    machine.offline = False
    assert machine.one_pass() == 0
    assert machine.head() == source


def test_an_image_that_cannot_be_pulled_is_tried_again(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.unpullable.add(image("edge", "two"))
    assert machine.one_pass() == 0
    assert machine.release() == {"one"} and machine.state()["failed"] == ""
    machine.unpullable.clear()
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_full_disk_is_found_before_anything_is_touched(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.free = 1024**3
    settings = machine.root / "var/lib/globalens/images.env"
    before = json.dumps(machine.containers), settings.stat().st_ino
    assert machine.one_pass() == 0
    assert (json.dumps(machine.containers), settings.stat().st_ino) == before
    assert any("image prune" in line for line in machine.log)
    assert "disk" in machine.pings[-1][1]
    machine.free = 20 * 1024**3
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_disk_that_fills_up_in_the_middle_goes_back_and_says_so(
    main: Main, machine: Machine, running: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    main.release("two")
    write = deploy.write

    def writes(path: Path, text: str) -> None:
        if path.name == "images.env" and image("worker", "two") in text:
            raise OSError(errno.ENOSPC, "No space left on device", str(path))
        write(path, text)

    monkeypatch.setattr(deploy, "write", writes)
    assert machine.one_pass() == 1
    assert_back_on(machine, running)
    assert "No space left on device" in machine.pings[-1][1]


def test_a_disk_with_no_room_for_a_note_still_reaches_the_monitor(
    main: Main, machine: Machine, running: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    main.release("two")

    def writes(path: Path, text: str) -> None:
        raise OSError(errno.ENOSPC, "No space left on device", str(path))

    monkeypatch.setattr(deploy, "write", writes)
    assert machine.one_pass() == 1
    assert machine.pings[-1][0].endswith("/fail")
    assert "No space left on device" in machine.pings[-1][1]


def test_a_rewritten_main_is_not_followed(main: Main, machine: Machine, running: str) -> None:
    main.release("two")
    git(main.path, "checkout", "--quiet", "--orphan", "other")
    main.release("three")
    git(main.path, "branch", "--force", "main", "other")
    assert machine.one_pass() == 0
    assert machine.release() == {"one"}
    assert "could not be fetched" in machine.pings[-1][1]


def test_an_unreadable_lock_changes_nothing(main: Main, machine: Machine, running: str) -> None:
    main.lock_is("", 'primary = "somewhere"\n')
    assert machine.one_pass() == 1
    assert machine.running() == {"postgres", *WRITERS}
    assert machine.pings[-1][0] == MONITOR + "/fail"


# --- two runs, and runs that are cut off -------------------------------------------------------


def test_a_second_run_leaves_the_first_alone(main: Main, machine: Machine, running: str) -> None:
    main.release("two")
    with (machine.root / "run/globalens.lock").open("w") as other:
        fcntl.flock(other, fcntl.LOCK_EX)
        assert machine.one_pass() == 0
        assert machine.log == [] and machine.pings == []
        fcntl.flock(other, fcntl.LOCK_SH)  # a report or a backup
        assert machine.one_pass() == 0
        assert machine.log == []
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


@pytest.mark.parametrize("step", ["checkout", "postgres", "-T migrate", "poll publish work"])
def test_a_rollout_cut_off_by_a_power_cut_is_finished_by_the_next_pass(
    main: Main, machine: Machine, running: str, step: str
) -> None:
    source = main.release("two")
    machine.cut_at = step
    with pytest.raises(PowerCut):
        machine.one_pass()
    machine.cut_at = ""
    assert machine.one_pass() == 0
    assert machine.release() == {"two"} and machine.head() == source


def test_a_release_that_takes_the_machine_down_is_given_up(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.cut_at = "poll publish work"
    for _ in range(deploy.TRIES):
        with pytest.raises(PowerCut):
            machine.one_pass()
    machine.cut_at = ""
    assert machine.one_pass() == 1
    assert "cut off" in machine.pings[-1][1]
    assert_back_on(machine, running)


# --- a pass that is killed in the middle of a command -------------------------------------------


def killed_in_the_middle_of_a_checkout(main: Main, machine: Machine, **files: str) -> None:
    """Git dies while it writes the files of the next release. A slow filter on its last file only
    makes sure of the moment; the rest is Git's own doing."""
    reached = machine.root / "reached"
    git(machine.tree, "config", "filter.slow.smudge", f"touch '{reached}'; sleep 30; cat")
    slow = {"zz/.gitattributes": "big filter=slow\n", "zz/big": "x"}
    main.release("two", **{"deploy/services": "poll work publish extra", **slow, **files})
    ordinary = machine.run

    def run(command: Sequence[str], **options: Any) -> str:
        if "checkout" not in command:
            return ordinary(command, **options)
        process = subprocess.Popen(list(command), start_new_session=True)
        while not reached.exists():
            assert process.poll() is None
            time.sleep(0.02)
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        raise PowerCut

    node = machine.node()
    node.run = run
    machine.now += 120
    with pytest.raises(PowerCut):
        deploy.deploy(node)
    git(machine.tree, "config", "filter.slow.smudge", "cat")


def test_git_killed_in_the_middle_of_a_checkout_stops_nothing(
    main: Main, machine: Machine, running: str
) -> None:
    killed_in_the_middle_of_a_checkout(main, machine)
    assert (machine.tree / ".git/index.lock").exists() and machine.head() == running
    assert machine.one_pass() == 0
    assert machine.release() == {"two"} and "extra" in machine.running()
    source = main.release("three")
    assert machine.one_pass() == 0
    assert machine.head() == source


def test_after_a_killed_checkout_the_good_release_runs_with_its_own_files(
    main: Main, machine: Machine, running: str
) -> None:
    """The half-written release is withdrawn. Its recipe and its units must go with it."""
    unit = {"deploy/systemd/globalens-extra.timer": "of the next release"}
    good = main.released
    killed_in_the_middle_of_a_checkout(main, machine, **unit)
    assert "extra" in (machine.tree / "deploy/services").read_text()
    main.lock_is(good)
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}
    assert "globalens-extra.timer" not in machine.timers
    assert (machine.tree / "deploy/services").read_text() == "poll work publish"
    assert not machine.state()["trying"]


@pytest.mark.parametrize("left", ["refs/globalens/main.lock", "packed-refs.lock", "index.lock"])
def test_a_lock_file_that_a_killed_git_left_does_not_deafen_the_server(
    main: Main, machine: Machine, running: str, left: str
) -> None:
    (machine.tree / ".git" / left).touch()
    main.roles(DRILL.format(node="paid", services='"publish"'))
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", "poll", "work"}


def test_a_checkout_that_git_cannot_read_any_more_is_written_again(
    main: Main, machine: Machine, running: str
) -> None:
    (machine.tree / ".git/index").write_bytes(b"")
    (machine.tree / "deploy/prod.lock").unlink()
    (machine.tree / "deploy/services").unlink()
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}
    assert (machine.tree / "deploy/prod.lock").exists()


def test_a_cut_between_the_files_and_their_images_is_repaired(
    main: Main, machine: Machine, running: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The new recipe needs a variable that images.env does not hold yet, so Compose refuses to
    do anything at all. The planned stop that came in the meantime must work all the same."""
    main.release("two", **{"deploy/needs": "GL_NODE_EXTRA"})
    write = deploy.write

    def cut(path: Path, text: str) -> None:
        if path.name == "images.env" and (machine.tree / "deploy/needs").exists():
            raise PowerCut
        write(path, text)

    with monkeypatch.context() as patch, pytest.raises(PowerCut):
        patch.setattr(deploy, "write", cut)
        machine.one_pass()
    main.roles(DRILL.format(node="paid", services='"work"'))
    machine.one_pass()
    assert machine.running() == {"postgres", "poll", "publish"}
    assert machine.release() == {"one"} and machine.head() == running


def test_a_cut_does_not_make_a_good_release_fail(
    main: Main, machine: Machine, running: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Release two brings an image, and a recipe that cannot be read without it. After the cut
    its recipe is here and the image's name is not: the next pass must start from release one,
    or the role guard cannot even be asked and release two takes the blame."""
    main.release("two", **{"deploy/needs": "GL_API_IMAGE"})
    main.lock_is(main.released + f'api = "{image("api", "two")}"\n')
    write = deploy.write

    def cut(path: Path, text: str) -> None:
        if path.name == "images.env" and (machine.tree / "deploy/needs").exists():
            raise PowerCut
        write(path, text)

    with monkeypatch.context() as patch, pytest.raises(PowerCut):
        patch.setattr(deploy, "write", cut)
        machine.one_pass()
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_release_cut_off_while_it_is_watched_must_still_publish(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.silent.add(image("worker", "two"))
    node, began = machine.node(), machine.now + 120

    def sleep(seconds: float) -> None:
        machine.now += seconds
        if machine.now - began > 600:
            raise PowerCut

    node.sleep = sleep
    machine.now += 120
    with pytest.raises(PowerCut):
        deploy.deploy(node)
    assert machine.one_pass() == 1
    assert "publish finished no pass" in machine.pings[-1][1]
    assert_back_on(machine, running)


# --- roles -------------------------------------------------------------------------------------

DRILL = 'primary = "paid"\n[drill]\nnode = "{node}"\nservices = [{services}]\n'


def test_a_planned_stop_holds_until_the_lock_lifts_it(
    main: Main, machine: Machine, running: str
) -> None:
    main.roles(DRILL.format(node="paid", services='"publish", "reports"'))
    for _ in range(2):
        assert machine.one_pass() == 0
        assert machine.running() == {"postgres", "poll", "work"}
        assert machine.timers == {"globalens-deploy.timer"}
    main.roles('primary = "paid"\n')
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}
    assert "globalens-reports.timer" in machine.timers


def test_a_bad_release_does_not_undo_a_planned_stop(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    main.roles(DRILL.format(node="paid", services='"work"'))
    machine.crashing.add(image("worker", "two"))
    assert machine.one_pass() == 1
    assert machine.release() == {"one"} and machine.running() == {"postgres", "poll", "publish"}


@pytest.mark.parametrize("trouble", ["pull", "disk", "guard", "no release"])
def test_the_lock_is_obeyed_even_when_its_release_has_to_wait(
    main: Main, machine: Machine, running: str, trouble: str
) -> None:
    main.release("two")
    if trouble == "no release":
        main.released = ""
    main.roles(DRILL.format(node="paid", services='"work", "reports"'))
    if trouble == "pull":
        machine.unpullable.add(image("worker", "two"))
    if trouble == "disk":
        machine.free = 0
    if trouble == "guard":
        machine.guard = deploy.GUARD_REFUSED
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", "poll", "publish"}
    assert machine.timers == {"globalens-deploy.timer"}
    assert "[drill]" in (machine.tree / "deploy/prod.lock").read_text()
    main.roles('primary = "paid"\n')
    if trouble != "no release":
        assert machine.one_pass() == 0
        assert machine.running() == {"postgres", *WRITERS}, "a lifted stop does not wait either"
        assert "globalens-reports.timer" in machine.timers


def merged_during_the_watch(machine: Machine, merge: Any) -> list[float]:
    """Run one pass and merge something once the new release has started. Returns the moment."""
    node, moment = machine.node(), list[float]()

    def sleep(seconds: float) -> None:
        machine.now += seconds
        if not moment and machine.release() == {"two"}:
            moment.append(machine.now)
            merge()

    node.sleep = sleep
    machine.now += 120
    deploy.deploy(node)
    return moment


def test_a_planned_stop_does_not_wait_for_a_roll_out(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.silent.add(image("worker", "two"))
    stopped: list[float] = []
    ordinary = machine.docker

    def docker(words: list[str], command: Sequence[str]) -> str:
        if words[0] == "stop":
            stopped.append(machine.now)
        return ordinary(words, command)

    machine.docker = docker  # type: ignore[method-assign]
    stop = DRILL.format(node="paid", services='"publish"')
    (merged,) = merged_during_the_watch(machine, lambda: main.roles(stop))
    assert stopped and stopped[0] - merged <= 130
    assert machine.running() == {"postgres", "poll", "work"}
    assert machine.release() == {"one"}, "it could not show that it publishes"


def merged_while_the_guard_works(machine: Machine, nth: int, merge: Any) -> list[tuple[str, float]]:
    """Merge something a minute into the nth time a guard is asked. Returns when `publish` was
    started or stopped from then on, in seconds."""
    seen: list[tuple[str, float]] = []
    moment = list[float]()
    ordinary, docker = machine.up, machine.docker

    def note(what: str) -> None:
        if moment:
            seen.append((what, machine.now - moment[0]))

    def while_guarding(asked: int) -> None:
        if asked == nth:
            moment.append(machine.now)
            merge()

    def up(names: list[str], images: dict[str, str]) -> None:
        if "publish" in names:
            note("start")
        ordinary(names, images)

    def stop(words: list[str], command: Sequence[str]) -> str:
        if words[0] == "stop" and machine.containers["publish"]["Id"] in words:
            note("stop")
        return docker(words, command)

    machine.while_guarding = while_guarding
    machine.up = up  # type: ignore[method-assign]
    machine.docker = stop  # type: ignore[method-assign]
    machine.asked.clear()
    machine.one_pass()
    assert moment, "the guard was not asked that often"
    return seen


OTHER_ROLES = [
    pytest.param('primary = "paid"\n[drill]\nnode = "paid"\nservices = ["publish"]\n', id="drill"),
    pytest.param('primary = "free"\n', id="other primary"),
]


@pytest.mark.parametrize("roles", OTHER_ROLES)
@pytest.mark.parametrize("nth", [1, 2])
def test_a_stop_merged_while_the_guard_works_is_obeyed_within_minutes(
    main: Main, machine: Machine, running: str, nth: int, roles: str
) -> None:
    """The guard may take 40 minutes. The release before goes on publishing all that time."""
    main.release("two")
    machine.guard_takes, machine.restores = 2300, True
    seen = merged_while_the_guard_works(machine, nth, lambda: main.roles(roles))
    assert [what for what, _ in seen] == ["stop"], "publish was started against the lock"
    assert seen[0][1] <= 130
    assert "publish" not in machine.running() and machine.state()["failed"] == ""


@pytest.mark.parametrize("roles", OTHER_ROLES)
@pytest.mark.parametrize("answer", [0, 1, deploy.GUARD_REFUSED, deploy.NO_ANSWER])
def test_a_stop_merged_during_a_short_guard_is_seen_right_after_it(
    main: Main, machine: Machine, running: str, answer: int, roles: str
) -> None:
    """Too short to look meanwhile, and whatever the guard answers: going back would start the
    publisher as well."""
    main.release("two")
    machine.guard_takes, machine.guards = 100, [0, answer]
    seen = merged_while_the_guard_works(machine, 2, lambda: main.roles(roles))
    assert "start" not in [what for what, _ in seen]
    assert "publish" not in machine.running()


@pytest.mark.parametrize("new_server", [False, True])
@pytest.mark.parametrize("minutes", [5, 37])  # the second one is after the last look
def test_a_stop_taken_back_while_the_guard_works_leaves_nothing_behind(
    main: Main,
    machine: Machine,
    minutes: int,
    new_server: bool,
    request: pytest.FixtureRequest,
) -> None:
    """The roles are the old ones again, but the stop's lock was written to the server. The
    publisher's own guard would read that one, and the release would count as failed."""
    nth = 1 if new_server else 2
    if not new_server:
        request.getfixturevalue("running")
    main.release("two")
    machine.guard_takes, machine.restores = 2300, True
    ordinary, wait = machine.up, machine.wait_for_the_guard
    drills: list[Any] = []  # in the lock beside which `publish` was started

    def works(meanwhile: Callable[[], None]) -> None:
        began, mine = machine.now, len(machine.asked) + 1 == nth

        def look() -> None:
            meanwhile()
            if mine and machine.now - began >= minutes * 60 and not taken_back:
                assert "[drill]" in (machine.tree / "deploy/prod.lock").read_text()
                main.roles('primary = "paid"\n')
                taken_back.append(machine.now)

        taken_back: list[float] = []
        wait(look)
        assert taken_back or not mine

    def up(names: list[str], images: dict[str, str]) -> None:
        if "publish" in names:
            lock = deploy.parse_roles((machine.tree / "deploy/prod.lock").read_text())
            drills.append(lock.drill)
        ordinary(names, images)

    def merge(asked: int) -> None:
        if asked == nth:
            main.roles(DRILL.format(node="paid", services='"publish"'))

    machine.asked.clear()
    machine.while_guarding = merge
    machine.wait_for_the_guard = works  # type: ignore[method-assign]
    machine.up = up  # type: ignore[method-assign]
    assert machine.one_pass() == 0
    assert drills and not any(drills)
    assert machine.release() == {"two"} and machine.state()["failed"] == ""


def test_a_look_that_fails_does_not_disturb_the_guard(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.guard_takes = 600

    def cut_off(nth: int) -> None:
        machine.offline = True

    machine.while_guarding = cut_off
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_long_command_is_looked_away_from_and_keeps_its_output(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(deploy, "LOOK_AGAIN", 0.05)
    looks: list[float] = []
    slow = [sys.executable, "-c", "import time; print('a'); time.sleep(0.6); print('b')"]
    said = deploy.run_command(slow, timeout=30, meanwhile=lambda: looks.append(time.monotonic()))
    assert said == "a\nb\n" and len(looks) >= 2
    began = time.monotonic()
    with pytest.raises(deploy.CommandFailed) as late:
        deploy.run_command([sys.executable, "-c", "import time; time.sleep(60)"], timeout=0.3)
    assert late.value.status == deploy.NO_ANSWER and time.monotonic() - began < 30


def test_a_stop_of_another_service_only_starts_the_watch_again(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.slow[image("worker", "two")] = 600
    stop = DRILL.format(node="paid", services='"work"')
    merged_during_the_watch(machine, lambda: main.roles(stop))
    assert machine.running() == {"postgres", "poll", "publish"}
    assert machine.release() == {"two"} and machine.state()["good"]["source"] == machine.head()


def test_a_stop_merged_during_the_downloads_is_obeyed_before_the_next_one(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    ordinary = machine.docker

    def docker(words: list[str], command: Sequence[str]) -> str:
        if words[0] == "pull" and image("worker", "two") not in machine.pulled:
            main.roles(DRILL.format(node="paid", services='"work"'))
        if words[0] == "pull" and "edge" in words[-1]:
            assert "work" not in machine.running()
        return ordinary(words, command)

    machine.docker = docker  # type: ignore[method-assign]
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", "poll", "publish"}
    assert machine.release() == {"two"}


@pytest.mark.parametrize("release", ['[release]\nsource = "x"\n', "[images]\n"])
def test_a_release_that_cannot_be_read_does_not_hide_the_roles(
    main: Main, machine: Machine, running: str, release: str
) -> None:
    main.lock_is(release, DRILL.format(node="paid", services='"publish"'))
    machine.containers["poll"]["State"]["Running"] = False
    assert machine.one_pass() == 1
    assert machine.running() == {"postgres", "poll", "work"}, "and the rest is kept up"
    assert machine.pings[-1][0] == MONITOR + "/fail"
    main.lock_is(release, 'primary = "free"\n')
    machine.one_pass()
    assert machine.running() == {"postgres"}


def test_a_release_may_bring_an_image_this_deployer_does_not_know(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    main.lock_is(main.released + f'api = "{image("api", "two")}"\n')
    assert machine.one_pass() == 0
    assert (
        image("api", "two") in machine.root.joinpath("var/lib/globalens/images.env").read_text()
    ), "the recipe can use it"
    assert machine.release() == {"two"}


def test_a_drill_on_the_other_node_stops_nothing_here(
    main: Main, machine: Machine, running: str
) -> None:
    main.roles(DRILL.format(node="free", services='"publish", "postgres"'))
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}


def test_a_drill_can_stop_the_database(main: Main, machine: Machine, running: str) -> None:
    names = ", ".join(f'"{name}"' for name in sorted({"postgres", *WRITERS}))
    main.roles(DRILL.format(node="paid", services=names))
    assert machine.one_pass() == 0
    assert machine.running() == set()


def test_a_node_that_is_not_primary_starts_nothing(main: Main, machine: Machine) -> None:
    main.release("one")
    main.roles('primary = "free"\n')
    assert machine.one_pass() == 0
    assert machine.containers == {} and machine.pulled == set()
    assert machine.timers == {"globalens-deploy.timer"}


def test_a_node_that_loses_the_role_stops_its_services(
    main: Main, machine: Machine, running: str
) -> None:
    main.roles('primary = "free"\n')
    main.release("two")
    main.roles('primary = "free"\n')
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres"} and machine.release() == {"one"}
    assert machine.timers == {"globalens-deploy.timer"}


def test_an_old_ledger_epoch_holds_a_release_back_untouched(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.guard = deploy.GUARD_REFUSED
    before = json.dumps(machine.containers)
    assert machine.one_pass() == 0
    assert json.dumps(machine.containers) == before and machine.migrated == [
        image("migrate", "one")
    ]
    assert "guard refuses" in machine.pings[-1][1] and machine.state()["failed"] == ""
    machine.guard = 0
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


def test_a_rebuilt_node_the_guard_refuses_starts_no_service(main: Main, machine: Machine) -> None:
    main.release("one")
    machine.guard = deploy.GUARD_REFUSED
    for _ in range(2):
        assert machine.one_pass() == 0
        assert machine.running() == {"postgres"}
    machine.guard = 0
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}


def test_a_long_recovery_is_waited_for_and_never_held_against_the_release(
    main: Main, machine: Machine
) -> None:
    main.release("one")
    machine.guard, machine.guard_takes, machine.restores = deploy.NO_ANSWER, 2400, True
    said = "later: the role guard is still restoring the ledger"
    for _ in range(deploy.TRIES + 1):
        assert machine.one_pass() == 0
        assert machine.pings[-1] == (MONITOR + "/log", said) and not machine.guard_left
        assert machine.running() == {"postgres"} and machine.state()["failed"] == ""
    machine.guard = 0
    assert machine.one_pass() == 0
    assert machine.running() == {"postgres", *WRITERS}


@pytest.mark.parametrize("takes", [2400, 0])
def test_a_release_whose_guard_never_answers_fails_after_three_passes(
    main: Main, machine: Machine, running: str, takes: int
) -> None:
    """It hangs, or the engine does."""
    commit = main.release("two")[:7]
    machine.guard, machine.guard_takes = deploy.NO_ANSWER, takes
    for nth in (1, 2):
        began = machine.now
        assert machine.one_pass() == 0
        said = f"later: the role guard of {commit} gave no answer, {nth} of 3 times"
        assert machine.pings[-1] == (MONITOR + "/log", said)
        assert machine.now - began < 1200, "the nightly backup waits only 20 minutes"
        assert machine.release() == {"one"} and not machine.guard_left
    machine.one_pass()
    said = f"{commit}: its role guard gave no answer 3 times; {running[:7]} runs"
    assert machine.pings[-1][0] == MONITOR + "/fail" and said in machine.pings[-1][1]
    asked = len(machine.asked)
    machine.one_pass()
    assert len(machine.asked) == asked, "a failed release is not tried again"
    assert machine.release() == {"one"} and "publish" in machine.running()


def test_only_silences_in_a_row_and_of_one_release_count(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    for answer in (deploy.NO_ANSWER, deploy.NO_ANSWER, deploy.GUARD_REFUSED, deploy.NO_ANSWER):
        machine.guard = answer
        assert machine.one_pass() == 0
    machine.guard = deploy.NO_ANSWER
    assert machine.one_pass() == 0
    main.release("three")
    assert machine.one_pass() == 0
    assert "1 of 3" in machine.pings[-1][1] and machine.state()["failed"] == ""


def test_a_guard_that_was_left_behind_is_removed_first(
    main: Main, machine: Machine, running: str
) -> None:
    main.release("two")
    machine.guard_left = True
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


@pytest.mark.parametrize("status", [1, deploy.NO_ANSWER])
def test_a_guard_that_cannot_be_removed_counts_as_a_silent_one(
    main: Main, machine: Machine, running: str, status: int
) -> None:
    """The release is not at fault, and the next guard could not have its name."""
    commit = main.release("two")[:7]
    machine.guard_left, machine.unremovable = True, status
    for nth in (1, 2):
        assert machine.one_pass() == 0
        assert machine.pings[-1][1].endswith(f"guard of {commit} gave no answer, {nth} of 3 times")
    assert machine.release() == {"one"} and "publish" in machine.running()
    machine.unremovable = 0
    assert machine.one_pass() == 0
    assert machine.release() == {"two"}


@pytest.mark.parametrize("nth", [1, 2, 3, 4])  # before and after the guard, both times
@pytest.mark.parametrize("status", [1, deploy.NO_ANSWER])
def test_a_stop_is_seen_even_if_the_guard_cannot_be_removed(
    main: Main, machine: Machine, running: str, nth: int, status: int
) -> None:
    main.release("two")
    started: list[str] = []
    ordinary = machine.up

    def merge(removal: int) -> None:
        if removal == nth:
            main.roles(DRILL.format(node="paid", services='"publish"'))
            machine.unremovable = status
            machine.up = up  # type: ignore[method-assign]

    def up(names: list[str], images: dict[str, str]) -> None:
        started.extend(names)
        ordinary(names, images)

    machine.removals = 0
    machine.while_removing = merge
    machine.one_pass()
    assert machine.unremovable and "publish" not in started
    assert "publish" not in machine.running() and machine.state()["failed"] == ""


def test_the_guards_signs_of_life_begin_as_the_deployer_expects() -> None:
    recovery = (ROOT / "apps/worker/src/worker/recovery.py").read_text()
    assert f'print(f"{deploy.RESTORING}' in recovery
    every = re.search(r"^SAY_EVERY = ([0-9.]+)$", recovery, re.MULTILINE)
    assert every and float(every[1]) < deploy.LOOK_AGAIN < deploy.SILENCE < deploy.RECOVERY


def test_the_tunnel_starts_only_with_its_token(main: Main, machine: Machine, running: str) -> None:
    node = machine.node()
    lock = deploy.parse_lock('primary = "paid"\n')
    assert "cloudflared" not in node.services(lock)
    (machine.root / "etc/globalens/secrets/tunnel_token").write_text("fake")
    assert "cloudflared" in node.services(lock)


# --- units -------------------------------------------------------------------------------------


def test_every_unit_in_the_release_is_installed_and_a_removed_one_goes(
    main: Main, machine: Machine, running: str
) -> None:
    units = machine.root / "etc/systemd/system"
    files = {
        "deploy/systemd/globalens-backup.service": "backup service",
        "deploy/systemd/globalens-backup.timer": "backup timer",
    }
    main.release("two", **files)
    assert machine.one_pass() == 0
    assert (units / "globalens-backup.service").read_text() == "backup service"
    assert "globalens-backup.timer" in machine.timers
    for name in files:
        (main.path / name).unlink()
    main.release("three")
    assert machine.one_pass() == 0
    assert not list(units.glob("globalens-backup.*"))
    assert "globalens-backup.timer" not in machine.timers


def test_every_unit_of_the_repository_has_a_name_the_deployer_installs() -> None:
    for path in (ROOT / "deploy/systemd").iterdir():
        if path.suffix in (".service", ".timer"):
            assert path.name.startswith("globalens-"), path.name
    timers = {path.stem for path in (ROOT / "deploy/systemd").glob("*.timer")}
    assert {f"{name}.service" for name in timers} <= {
        path.name for path in (ROOT / "deploy/systemd").glob("*.service")
    }
    for name in timers - {"globalens-deploy"}:
        unit = (ROOT / f"deploy/systemd/{name}.service").read_text()
        assert "/usr/bin/flock --shared /run/globalens.lock" in unit, name
