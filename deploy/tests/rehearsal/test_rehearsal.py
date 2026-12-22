"""The whole server path, once, in the order it happens: a bare Debian 13 machine is given the
script that the provider runs after an installation, and from then on nobody touches it. It
follows a lock on main: a first release, a second one, a third that is broken, a planned stop, a
reboot, and the loss of its role. At last its disk is lost, and a new machine takes over.

The machine is a container with systemd as its first process and its own Docker engine. Everything
it runs is the real thing: firstboot.py, Docker's packages from Docker's own repository, the
deployer and its timer, the stack's files, and this checkout's images. Around it, world.py plays
GitHub, the registry, GDELT, R2 and the monitor. Nothing is pushed anywhere.

The tests build on each other, so run them all, and stop at the first failure:

    uv run --no-sync pytest -x deploy/tests/rehearsal

It takes about half an hour, a few gigabytes of disk and the internet (Debian's and Docker's
package servers), so it is not part of `mise run test`; .github/workflows/rehearsal.yml runs it.
"""

import base64
import hashlib
import json
import os
import shutil
import subprocess
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

import pytest
from worker.prodlock import IMAGE_PREFIX, Release

from deploy.firstboot.firstboot import DOCKER_PACKAGES, seal
from deploy.rebuild.contract import SourcePins, render_request
from deploy.release import proposal

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
DEPLOYER = "/var/lib/globalens/deployer/current/deploy/deployer/deploy.py"
SWAP = "/var/lib/globalens/swapfile"
SERVICES = {"postgres", "poll", "work", "publish"}
HOSTS = (
    "github.com",
    "ghcr.io",
    "data.gdeltproject.org",
    "api.cloudflare.com",
    "0" * 32 + ".r2.cloudflarestorage.com",
    "public.test",
    "monitor.test",
)
SECRETS = {
    "healthcheck_url": "https://public.test/ping",
    "backup_ping_url": "https://monitor.test/backup",
    "deploy_ping_url": "https://monitor.test/deploy",
    "r2_analytics_token": "fixture-analytics",
    **{
        f"r2_{scope}_{part}": value
        for scope in ("raw", "lake_write", "lake_read", "cdn", "exports_read", "exports_write")
        for part, value in (("access_key_id", scope), ("secret_access_key", f"{scope}-private"))
    },
}


def run(
    *command: str, stdin: str | None = None, timeout: float = 1800, check: bool = True
) -> subprocess.CompletedProcess[str]:
    done = subprocess.run(
        command, input=stdin, capture_output=True, text=True, timeout=timeout, check=False
    )
    if check and done.returncode:
        words = " ".join(command)[:300]
        pytest.fail(f"{words}: exit {done.returncode}\n{done.stdout[-3000:]}{done.stderr[-6000:]}")
    return done


def wait_for(what: str, check: Callable[[], bool], seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while not check():
        assert time.monotonic() < deadline, f"not within {seconds:g} s: {what}"
        time.sleep(2)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# --- main, as GitHub would serve it ------------------------------------------------------------


@dataclass
class Main:
    """The repository the server follows: this checkout's files as one commit, and what the test
    adds. The Git directory is where world.py serves it from."""

    folder: Path
    images: dict[int, dict[str, str]] = field(default_factory=dict[int, dict[str, str]])
    sources: dict[int, str] = field(default_factory=dict[int, str])

    def __post_init__(self) -> None:
        self.tree = self.folder / "main"
        store = self.folder / "git/globalens/GlobaLens.git"
        store.parent.mkdir(parents=True)
        for name in run("git", "-C", str(ROOT), "ls-files", "-z").stdout.split("\0"):
            if name and (ROOT / name).is_file():
                (self.tree / name).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / name, self.tree / name, follow_symlinks=False)
        run("git", "init", "-q", "-b", "main", f"--separate-git-dir={store}", str(self.tree))
        self.commit()

    def git(self, *args: str) -> str:
        who = ("-c", "user.name=Rehearsal", "-c", "user.email=rehearsal@example.invalid")
        return run("git", "-C", str(self.tree), *who, *args).stdout.strip()

    def commit(self) -> str:
        self.git("add", "--all")
        self.git("commit", "-q", "--allow-empty", "-m", "rehearsal")
        return self.git("rev-parse", "HEAD")

    def edit(self, name: str, text: str) -> None:
        (self.tree / name).write_text(text)

    def read(self, name: str) -> str:
        return (self.tree / name).read_text()

    def release(self, number: int) -> None:
        """Commit what the release changes, then the lock that approves it, as two pull requests
        would."""
        self.sources.setdefault(number, "")
        self.sources[number] = self.sources[number] or self.commit()
        self.lock(number)

    def lock(self, number: int, *, primary: str = "paid", drill: str = "") -> None:
        text = f'primary = "{primary}"\n' + (f"\n[drill]\n{drill}\n" if drill else "")
        release = Release(self.sources[number], self.images[number])
        self.edit("deploy/prod.lock", proposal(text, release))
        self.commit()

    def short(self, number: int) -> str:
        return self.sources[number][:7]


def build_releases(folder: Path, main: Main, tag: str) -> None:
    """Three releases out of this checkout's images, in the form `docker pull` fetches them."""
    arch = run("docker", "version", "--format", "{{.Server.Arch}}").stdout.strip()
    environ = {**os.environ, "TAG": tag, "BUILDX_NO_DEFAULT_ATTESTATIONS": "1"}
    platform = ("--set", f"*.platform=linux/{arch}")
    built = subprocess.run(
        ["docker", "buildx", "bake", "--load", *platform], cwd=ROOT, env=environ, check=False
    )
    assert built.returncode == 0
    names = ("postgres", "migrate", "worker", "edge")
    bases = [w for n in names for w in ("--build-arg", f"{n.upper()}=globalens/{n}:{tag}")]
    context = folder / "context"
    (context / "migrations").mkdir(parents=True)
    shutil.copy(folder / "cert.pem", context)
    registry = folder / "registry"
    registry.mkdir()

    def build(target: str, reference: str, release: int = 0) -> None:
        run(
            *("docker", "build", "--quiet", "--provenance=false", "--target", target),
            *("--file", str(HERE / "release.Dockerfile"), "--build-arg", f"RELEASE={release}"),
            *(*bases, "--tag", reference, str(context)),
        )

    def export(target: str, name: str, release: int) -> str:
        reference = f"rehearsal/{name}:{tag}-{release}"
        build(target, reference, release)
        with subprocess.Popen(["docker", "save", reference], stdout=subprocess.PIPE) as saved:
            subprocess.run(["tar", "-x", "-C", registry], stdin=saved.stdout, check=True)
        assert saved.returncode == 0
        run("docker", "image", "rm", reference)
        (manifest,) = json.loads((registry / "index.json").read_text())["manifests"]
        return f"{IMAGE_PREFIX}{name}@{manifest['digest']}"

    build("world", f"rehearsal/world:{tag}")
    same = {name: export(name, name, 1) for name in ("postgres", "edge")}
    for release in (1, 2, 3):
        if release > 1:
            (context / f"migrations/900{release}_rehearsal.sql").write_text(
                f"-- migrate:up\ncreate table ingest.rehearsal_{release} (id int);\n"
                f"-- migrate:down\ndrop table ingest.rehearsal_{release};\n"
            )
        main.images[release] = {
            **same,
            "migrate": export("migrate", "migrate", release),
            "worker": export("broken-worker" if release == 3 else "worker", "worker", release),
        }


# --- the server --------------------------------------------------------------------------------


@dataclass
class Server:
    tag: str
    main: Main
    before: list[str] = field(default_factory=list[str])  # the ledger of the machine that is lost

    def __post_init__(self) -> None:
        self.name, self.world = f"{self.tag}-node", f"{self.tag}-world"

    def create(self) -> None:
        """A bare machine. /var/lib is a volume: Docker's layers and a swap file need a real file
        system."""
        run(
            *("docker", "run", "--detach", "--name", self.name, "--network", self.tag),
            *("--privileged", "--cgroupns", "private", "--tmpfs", "/run", "--tmpfs", "/tmp"),
            *("--volume", f"{self.tag}:/var/lib", f"rehearsal/node:{self.tag}"),
        )
        wait_for("systemd is up", self.boot_finished, 120)
        trusted = "/usr/local/share/ca-certificates/rehearsal.crt"
        run("docker", "cp", str(self.main.folder / "cert.pem"), f"{self.name}:{trusted}")
        self.sh("update-ca-certificates")

    def destroy(self) -> None:
        # The kernel is shared: swap that stays on would outlive the container and hold its file.
        self.sh("swapoff", SWAP, check=False)
        run("docker", "rm", "--force", "--volumes", self.name, check=False)
        run("docker", "volume", "rm", self.tag, check=False)

    def install(self, number: int) -> subprocess.CompletedProcess[str]:
        """Run the script that rebuild.yml sends for this release, as OVH does."""
        template = (ROOT / "deploy/rebuild/post-install.sh.in").read_bytes()
        program = (ROOT / "deploy/firstboot/firstboot.py").read_bytes()
        firewall = (ROOT / "deploy/firstboot/firewall.nft").read_bytes()
        key = os.urandom(32).hex()
        bundle = seal((self.main.folder / "bundle.json").read_bytes(), key)
        (self.main.folder / "bundle").write_bytes(bundle)
        where = {"url": "https://public.test/bundle", "sha256": digest(bundle), "key": key}
        token = b"glboot1." + base64.urlsafe_b64encode(json.dumps(where).encode())
        source = self.main.sources[number]
        pins = SourcePins(source, digest(template), digest(program), digest(firewall))
        script = render_request(
            "debian-13", ["debian-13"], pins, template, program, firewall, token, digest(token)
        ).body()["postInstallScript"]
        self.sh("sh", "-c", "umask 077; cat > /root/post-install", stdin=script)
        done = self.sh("bash", "/root/post-install", timeout=1500)
        assert token.decode() not in done.stdout + done.stderr
        return done

    def sh(
        self, *command: str, stdin: str | None = None, check: bool = True, timeout: float = 900
    ) -> subprocess.CompletedProcess[str]:
        interactive = ("-i",) if stdin is not None else ()
        whole = ("docker", "exec", *interactive, self.name, *command)
        return run(*whole, stdin=stdin, check=check, timeout=timeout)

    def out(self, *command: str) -> str:
        return self.sh(*command).stdout.strip()

    def compose(self, *args: str) -> str:
        return self.out("/opt/globalens/deploy/node-compose", *args)

    def state(self) -> dict[str, Any]:
        found = self.sh("cat", "/var/lib/globalens/deploy.json", check=False)
        return json.loads(found.stdout) if found.returncode == 0 else {}

    def good(self) -> str | None:
        good: dict[str, Any] = self.state().get("good") or {}
        return good.get("source")

    def containers(self) -> dict[str, dict[str, Any]]:
        ids = self.compose("ps", "--all", "--quiet").split()
        text = self.out("docker", "inspect", *ids) if ids else "[]"
        found = cast("list[dict[str, Any]]", json.loads(text))
        return {item["Config"]["Labels"]["com.docker.compose.service"]: item for item in found}

    def running(self) -> set[str]:
        return {name for name, item in self.containers().items() if item["State"]["Running"]}

    def releases(self) -> dict[str, str]:
        """The image each of our own containers runs, as the lock would name it."""
        return {name: item["Config"]["Image"] for name, item in self.containers().items()}

    def sequence(self) -> int:
        query = (
            "select coalesce(max(seq), 0) from ingest.publish_pass where finished_at is not null"
        )
        return int(self.psql(query))

    def psql(self, query: str) -> str:
        return self.compose(
            *("exec", "-T", "postgres", "psql", "-XAt", "-U", "postgres", "-d", "globalens"),
            *("-c", query),
        )

    def one_pass(self) -> int:
        """What the timer does, now. Joins a pass that is already running, so it may miss a commit
        made during it: a caller that waits for one passes twice."""
        return self.sh("systemctl", "start", "globalens-deploy.service", check=False).returncode

    def follow(self) -> int:
        self.one_pass()
        return self.one_pass()

    def told(self) -> list[tuple[str, str]]:
        """What the monitor heard from the deployer, oldest first."""
        lines = run("docker", "logs", self.world).stdout.splitlines()
        said = map(json.loads, lines)
        return [(p.removeprefix("/deploy"), text) for p, text in said if p.startswith("/deploy")]

    def get(self, path: str) -> bytes:
        """A public file, read from outside the server."""
        program = (
            "import base64, ssl, sys, urllib.request as u; "
            "c = ssl.create_default_context(cafile='/fixture/cert.pem'); "
            "print(base64.b64encode(u.urlopen(sys.argv[1], context=c, timeout=9).read()).decode())"
        )
        url = f"https://public.test/{path}"
        return base64.b64decode(
            run("docker", "exec", self.world, "python", "-c", program, url).stdout
        )

    def switch(self, name: str, on: bool) -> None:
        run("docker", "exec", self.world, *(("touch",) if on else ("rm",)), f"/run/{name}")

    def objects(self) -> dict[str, str]:
        """Everything in the buckets, with its hash."""
        return json.loads(self.get("every-object"))

    def files(self) -> list[str]:
        """What the ledger says of every published file."""
        return self.psql(
            "select stream, stamp, seq, size, md5, rows, raw_key, parquet_key, listed_at,"
            " loaded_at, published_at from ingest.interval where state = 'published'"
            " order by stamp, stream"
        ).splitlines()

    def passes(self) -> list[str]:
        """Every finished pass and what it made public."""
        return self.psql(
            "select seq, manifest_key from ingest.publish_pass where finished_at is not null"
            " order by seq"
        ).splitlines()

    def may_be_erased(self) -> subprocess.CompletedProcess[str]:
        """What rebuild.yml asks before it erases a server that has published."""
        program = (
            "import json\n"
            "from deploy.rebuild.server import POINTER, from_environment\n"
            "bundle = json.load(open('/fixture/bundle.json'))\n"
            "names = ('OVH_APPLICATION_KEY', 'OVH_APPLICATION_SECRET', 'OVH_CONSUMER_KEY',"
            " 'OVH_SERVICE', 'BUNDLE_KEY_ID', 'BUNDLE_KEY_SECRET')\n"
            "env = dict.fromkeys(names, 'x') | bundle['settings']\n"
            "env |= {f'NODE_{k.upper()}': v for k, v in bundle['secrets'].items()}\n"
            "server = from_environment(env)\n"
            "server.restorable(server.stored(POINTER))\n"
        )
        trust = ("--env", "AWS_CA_BUNDLE=/fixture/cert.pem")
        return run("docker", "exec", *trust, self.world, "python", "-c", program, check=False)

    def boot_finished(self) -> bool:
        said = self.sh("systemctl", "is-system-running", check=False).stdout.strip()
        return said in ("running", "degraded")


@pytest.fixture(scope="module")
def server(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Server]:
    folder = tmp_path_factory.mktemp("rehearsal")
    tag = "rehearsal-" + uuid.uuid4().hex[:8]
    run(
        *("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"),
        *("-keyout", str(folder / "key.pem"), "-out", str(folder / "cert.pem")),
        *("-subj", "/CN=rehearsal", "-addext"),
        "subjectAltName=" + ",".join(f"DNS:{host}" for host in HOSTS),
    )
    settings = {"GL_NOW_JSON": "https://public.test/now.json", "GL_R2_ACCOUNT_ID": "0" * 32}
    made_key = run("age-keygen").stdout.splitlines()[-1]  # a real one: the publisher reads it
    secrets = SECRETS | {"backup_key": made_key}
    bundle = json.dumps({"v": 1, "secrets": secrets, "settings": settings})
    (folder / "bundle.json").write_text(bundle)
    main = Main(folder)
    build_releases(folder, main, tag)
    run("docker", "build", "--quiet", "--tag", f"rehearsal/node:{tag}", "-",
        stdin=(HERE / "node.Dockerfile").read_text())  # fmt: skip
    made = Server(tag, main)
    try:
        # A fixed range, so that the server's own engine cannot choose the same one for the stack.
        run("docker", "network", "create", "--subnet", "10.77.0.0/24", tag)
        aliases = [word for host in HOSTS for word in ("--network-alias", host)]
        run(
            *("docker", "run", "--detach", "--name", made.world, "--network", tag, *aliases),
            *("--volume", f"{folder}:/fixture", "--volume", f"{ROOT}:/repository:ro"),
            *("--volume", f"{ROOT / 'packages/gdelt/tests/golden'}:/golden:ro"),
            f"rehearsal/world:{tag}",
        )
        made.create()
        yield made
    finally:
        for unit in ("globalens-deploy", "globalens-reports", "globalens-firewall-check", "docker"):
            log = made.sh("journalctl", "--no-pager", "-n", "300", "-u", unit, check=False)
            print(f"--- {unit}\n{log.stdout}")
        made.destroy()
        run("docker", "rm", "--force", "--volumes", made.world, check=False)
        run("docker", "network", "rm", tag, check=False)
        shutil.rmtree(folder / "registry", ignore_errors=True)


# --- the path ----------------------------------------------------------------------------------


def test_the_first_boot_needs_nothing_but_the_script(server: Server) -> None:
    server.main.release(1)
    done = server.install(1)
    for private in ("cdn-private", "monitor.test"):
        assert private not in done.stdout + done.stderr
    assert "the deployer is installed" in done.stdout
    assert SWAP in server.out("swapon", "--show=NAME", "--noheadings")
    assert set(server.out("apt-mark", "showhold").split()) == set(DOCKER_PACKAGES)
    for name, version in DOCKER_PACKAGES.items():
        assert server.out("dpkg-query", "-W", "-f", "${Version}", name) == version
    for unit in ("docker.service", "nftables.service", "globalens-deploy.timer"):
        assert server.out("systemctl", "is-enabled", unit) == "enabled"
    connect = f"import socket; socket.create_connection(('{server.name}', 22), 3)"
    assert run("docker", "exec", server.world, "python", "-c", connect, check=False).returncode


def test_the_timer_rolls_out_the_first_release_by_itself(server: Server) -> None:
    main = server.main
    wait_for("release 1 is the good one", lambda: server.good() == main.sources[1], 900)
    assert server.running() == SERVICES
    assert server.releases()["work"] == main.images[1]["worker"]
    wait_for("a published pass", lambda: server.sequence() > 0, 180)
    assert json.loads(server.get("now.json"))["seq"] > 0
    wait_for("the monitor hears it", lambda: ("", f"{main.short(1)} runs") in server.told(), 60)


def test_the_daily_reports_run_with_a_credential_the_server_made(server: Server) -> None:
    assert server.out("systemctl", "is-enabled", "globalens-reports.timer") == "enabled"
    server.sh("systemctl", "start", "globalens-reports.service")
    assert json.loads(server.get("stats.json"))["v"] == 1
    assert "charges_cents" in json.loads(server.get("cost.json"))


def test_an_update_of_debians_firewall_package_cuts_nothing_off(server: Server) -> None:
    """Debian restarts nftables.service after such an update."""

    def rules() -> list[str]:
        return sorted(server.out("nft", "-s", "list", "ruleset").splitlines())

    before = rules()
    assert any("docker" in line.lower() for line in before)
    server.sh("systemctl", "restart", "nftables.service")
    assert rules() == before
    settings = server.out("apt-config", "dump")
    assert 'Unattended-Upgrade::Automatic-Reboot "true";' in settings
    assert 'APT::Periodic::Unattended-Upgrade "1";' in settings
    # The deployer stops the database by its container, which must know how long that may take.
    assert server.containers()["postgres"]["Config"]["StopTimeout"] == 60


def test_a_release_during_an_outage_waits_and_changes_nothing(server: Server) -> None:
    main = server.main
    before = server.containers()
    unit = "[Unit]\nDescription=Rehearsal\n[Service]\nType=oneshot\nExecStart=/bin/true\n"
    timer = "[Timer]\nOnCalendar=yearly\n[Install]\nWantedBy=timers.target\n"
    main.edit("deploy/systemd/globalens-rehearsal.service", unit)
    main.edit("deploy/systemd/globalens-rehearsal.timer", timer)
    main.edit("deploy/deployer/deploy.py", main.read("deploy/deployer/deploy.py") + "# release 2\n")
    server.switch("offline", True)
    main.release(2)
    assert server.follow() == 0
    assert server.told()[-1] == ("/log", f"later: main could not be fetched; {main.short(1)} runs")
    after = server.containers()
    assert {name: item["Id"] for name, item in after.items()} == {
        name: item["Id"] for name, item in before.items()
    }
    assert server.running() == SERVICES


def test_the_second_release_replaces_the_first_and_a_second_pass_stays_out(server: Server) -> None:
    main = server.main
    database, passes = server.containers()["postgres"]["Id"], server.sequence()
    first_deployer = server.out("readlink", "/var/lib/globalens/deployer/current")
    server.switch("offline", False)
    server.sh("systemctl", "start", "--no-block", "globalens-deploy.service")
    wait_for("the roll-out has begun", lambda: bool(server.state().get("trying")), 300)
    second = server.out("python3", "-I", "-B", DEPLOYER, "run")
    assert second == "deploy: a deployment or a job is running; next time"

    wait_for("release 2 is the good one", lambda: server.good() == main.sources[2], 600)
    assert server.follow() == 0
    assert server.running() == SERVICES
    for service in ("poll", "work", "publish"):
        assert server.releases()[service] == main.images[2]["worker"]
    assert server.containers()["postgres"]["Id"] == database  # its image did not change
    assert server.psql("select to_regclass('ingest.rehearsal_2') is not null") == "t"
    assert server.sequence() > passes
    # The release brought a timer and its own deployer, and the pass above already ran that one.
    assert server.out("systemctl", "is-enabled", "globalens-rehearsal.timer") == "enabled"
    assert server.out("readlink", "/var/lib/globalens/deployer/current") != first_deployer
    assert "# release 2" in server.out("cat", DEPLOYER)
    # Release 1's own images are gone, so releases do not fill the disk.
    kept = server.out("docker", "image", "ls", "--digests", "--format", "{{.Digest}}")
    assert main.images[1]["worker"].split("@")[1] not in kept


def test_a_broken_release_undoes_itself_and_is_not_tried_again(server: Server) -> None:
    main = server.main
    deployer = server.out("readlink", "/var/lib/globalens/deployer/current")
    main.edit("deploy/deployer/deploy.py", "raise SystemExit('a broken deployer')\n")
    main.release(3)
    assert server.follow() != 0
    path, text = server.told()[-1]
    assert path == "/fail"
    assert text.startswith(f"{main.short(3)}: ")
    assert text.endswith(f"did not stay up; {main.short(2)} runs")

    assert server.good() == main.sources[2]
    assert server.out("git", "-C", "/opt/globalens", "rev-parse", "HEAD") == main.sources[2]
    assert server.out("readlink", "/var/lib/globalens/deployer/current") == deployer
    assert server.running() == SERVICES
    # Its migration worked before its start failed. It stays, and release 2 publishes on top.
    assert server.psql("select to_regclass('ingest.rehearsal_3') is not null") == "t"
    # A publisher that restarts finishes a pass at once, and the next with the quarter hour.
    started = server.containers()["publish"]["State"]["StartedAt"]
    since = f"select max(finished_at) > '{started}' from ingest.publish_pass"
    wait_for("release 2 publishes again", lambda: server.psql(since) == "t", 180)

    before = {name: item["Id"] for name, item in server.containers().items()}
    assert server.follow() != 0  # it goes on telling the monitor, until the lock changes
    assert {name: item["Id"] for name, item in server.containers().items()} == before
    assert server.releases()["work"] == main.images[2]["worker"]


def test_a_planned_stop_holds_through_a_reboot(server: Server) -> None:
    main = server.main
    main.lock(2, drill='node = "paid"\nservices = ["publish", "reports"]')
    assert server.follow() == 0
    assert server.running() == SERVICES - {"publish"}
    assert server.sh("systemctl", "is-enabled", "globalens-reports.timer", check=False).returncode

    run("docker", "restart", "-t", "120", server.name)
    wait_for("systemd is up again", server.boot_finished, 180)
    wait_for("the rest is back", lambda: server.running() == SERVICES - {"publish"}, 180)
    firewall = "globalens-firewall-check.service"
    assert server.out("systemctl", "show", "-P", "Result", firewall) == "success"
    assert server.out("systemctl", "is-active", "globalens-deploy.timer") == "active"
    assert server.follow() == 0
    assert server.running() == SERVICES - {"publish"}

    passes = server.sequence()
    main.lock(2)
    # No help this time: after the reboot, the timer alone has to notice.
    wait_for("publish is back", lambda: server.running() == SERVICES, 300)
    wait_for("and it publishes", lambda: server.sequence() > passes, 180)
    wait_for(
        "the reports' timer is back",
        lambda: server.sh("systemctl", "is-enabled", "globalens-reports.timer", check=False)
        .stdout.startswith("enabled"),
        120,
    )  # fmt: skip


def test_a_server_that_is_not_primary_runs_only_its_database(server: Server) -> None:
    main = server.main
    main.lock(2, primary="free")
    assert server.follow() == 0
    assert server.running() == {"postgres"}
    for timer in ("globalens-reports.timer", "globalens-rehearsal.timer"):
        assert server.sh("systemctl", "is-enabled", timer, check=False).returncode
    main.lock(2)
    assert server.follow() == 0
    assert server.running() == SERVICES


def test_a_new_server_that_can_read_no_backup_and_no_journal_changes_nothing(
    server: Server,
) -> None:
    """The machine and its disk are gone. All there is: last night's backup, and what the publisher
    left beside the public files."""
    server.sh("systemctl", "stop", "globalens-deploy.timer")  # it would start `publish` again
    server.one_pass()
    server.sh("systemctl", "start", "globalens-backup.service")
    backed_up = server.sequence()
    # At least one pass after the backup: a publisher that starts makes one.
    server.compose("restart", "publish")
    wait_for("a pass after the backup", lambda: server.sequence() > backed_up, 180)
    server.compose("stop", "publish")
    server.before = [*server.files(), *server.passes()]
    pointer = json.loads(server.get("now.json"))
    assert pointer["seq"] == server.sequence()

    asked = server.may_be_erased()
    assert asked.returncode == 0, asked.stderr
    assert f"a backup up to pass {backed_up}, " in asked.stdout
    server.switch("lost", True)
    refused = server.may_be_erased()
    assert refused.returncode and "R2 does not say whether journal/" in refused.stderr

    # A first boot takes its deployer from the newest main, so the broken one must be gone from it.
    deployer = "deploy/deployer/deploy.py"
    server.main.edit(deployer, (ROOT / deployer).read_text())
    server.main.lock(2)
    server.destroy()
    held = server.objects()
    server.create()
    server.install(2)
    waits = ("/log", "later: the role guard refuses to start here")
    wait_for("the new server refuses", lambda: server.told()[-1] == waits, 900)
    assert server.follow() == 0 and server.told()[-1] == waits  # and it goes on refusing
    assert server.running() == {"postgres"}
    rows = "(select count(*) from ingest.interval) + (select count(*) from ingest.publish_pass)"
    assert server.psql(f"select {rows}") == "0"
    assert server.objects() == held and json.loads(server.get("now.json")) == pointer


def test_a_new_server_brings_the_ledger_back_and_goes_on_with_a_higher_number(
    server: Server,
) -> None:
    pointer, held = json.loads(server.get("now.json")), server.objects()
    server.switch("lost", False)
    # Nobody helps: the timer asks again, and the role guard does the rest.
    wait_for("release 2 is the good one", lambda: server.good() == server.main.sources[2], 900)
    assert server.running() == SERVICES
    log = server.out("journalctl", "--no-pager", "-u", "globalens-deploy.service")
    assert f"rebuilt up to pass {pointer['seq']} from the backup of" in log

    wait_for("a new pass", lambda: server.sequence() > pointer["seq"], 180)
    after = json.loads(server.get("now.json"))
    assert after["seq"] > pointer["seq"] and after["written_at"] > pointer["written_at"]
    # Every file and every pass has its old number, and no file was published a second time.
    assert set(server.before) <= {*server.files(), *server.passes()}
    # Of what was public, only the pointer was replaced.
    still = server.objects()
    changed = {name for name, data in held.items() if still.get(name) != data}
    assert changed == {"/globalens-cdn/now.json"}
