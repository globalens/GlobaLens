"""The paid node's stack, running: the images built for this machine, started by Docker Compose
from deploy/compose/node-paid/compose.yaml with the test override beside this file.

One stack per run, under a project name of its own and cut off from the internet. Secrets are
random, written the way the first boot writes them (deploy/firstboot): a folder only root may
enter, with files any user may read, because Compose mounts each file into the containers that
name it and the containers do not run as root.

These tests need Docker, so they are not part of `mise run check`. They run under
`mise run test` and `mise run test:node`. With Docker down they fail; they never skip.
"""

import base64
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

import pytest

from . import report_measure

ROOT = Path(__file__).resolve().parents[3]
COMPOSE = ROOT / "deploy" / "compose" / "node-paid" / "compose.yaml"
OVERRIDE = Path(__file__).with_name("compose.test.yaml")
TAG = "test-" + uuid.uuid4().hex[:10]
PASSWORDS = ["postgres", "migrator", "worker", "readonly"]
REFUSED = 75  # worker.guard.EXIT_REFUSED


def run(
    command: list[str], *, timeout: int = 300, environ: dict[str, str] | None = None
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        command,
        capture_output=True,
        encoding="utf-8",
        timeout=timeout,
        check=False,
        env=environ,
        cwd=ROOT,
    )


def require_docker() -> None:
    if run(["docker", "info"], timeout=30).returncode != 0:
        pytest.fail(
            "Docker is not running, and the stack tests need it (start it with `open -ga Docker`).",
            pytrace=False,
        )


@pytest.fixture(scope="module")
def images() -> dict[str, str]:
    """The four images, built for this machine's architecture and loaded into Docker."""
    require_docker()
    arch = run(["docker", "version", "--format", "{{.Server.Arch}}"]).stdout.strip()
    assert arch in ("amd64", "arm64"), arch
    environ = {**os.environ, "TAG": TAG}
    built = run(
        ["docker", "buildx", "bake", "--load", "--set", f"*.platform=linux/{arch}"],
        timeout=1800,
        environ=environ,
    )
    assert built.returncode == 0, built.stderr[-4000:]
    return {name: f"globalens/{name}:{TAG}" for name in ("postgres", "migrate", "worker", "edge")}


@dataclass(frozen=True)
class Stack:
    project: str
    env_file: Path
    folder: Path
    driver: str = ""

    def compose(
        self, *args: str, extra: Path | None = None, timeout: int = 300
    ) -> subprocess.CompletedProcess[str]:
        command = ["docker", "compose", "-p", self.project, "--env-file", str(self.env_file)]
        command += ["-f", str(COMPOSE), "-f", str(OVERRIDE)]
        if self.driver:
            command += ["-f", str(self.folder / "memory-compose.yaml")]
        if extra is not None:
            command += ["-f", str(extra)]
        return run([*command, *args], timeout=timeout)

    def psql(self, sql: str) -> str:
        """Run SQL as the superuser through the server's own socket, and return the rows."""
        done = self.compose(
            "exec", "-T", "postgres", "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
            "-U", "postgres", "-d", "globalens", "-c", sql,
        )  # fmt: skip
        assert done.returncode == 0, done.stderr
        return done.stdout.strip()

    def containers(self) -> list[dict[str, Any]]:
        done = self.compose("ps", "--all", "--format", "json")
        assert done.returncode == 0, done.stderr
        text = done.stdout.strip()
        # One JSON object per line (Compose 2.21 and later) or one array (earlier).
        if text.startswith("["):
            return cast("list[dict[str, Any]]", json.loads(text))
        return [cast("dict[str, Any]", json.loads(line)) for line in text.splitlines() if line]

    def edge(
        self, extra: Path | None = None, pointer: str | None = None
    ) -> subprocess.CompletedProcess[str]:
        overrides = ["-e", f"GL_NOW_JSON=https://public.test/{pointer}"] if pointer else []
        return self.compose(
            "run", "--rm", "-T", "--no-deps", *overrides, "cloudflared", extra=extra
        )

    def public(self, path: str) -> bytes:
        # Read the same public HTTPS object a fresh visitor would, through the internal network.
        done = self.compose(
            "exec",
            "-T",
            "fixture",
            "python",
            "-c",
            "import base64, sys, ssl, urllib.request; "
            "ctx = ssl.create_default_context(cafile='/fixture/cert.pem'); "
            "print(base64.b64encode(urllib.request.urlopen(sys.argv[1], "
            "context=ctx, timeout=5).read()).decode())",
            "https://public.test/" + path,
        )
        assert done.returncode == 0, done.stderr
        return base64.b64decode(done.stdout.strip(), validate=True)


@pytest.fixture(scope="module")
def stack(images: dict[str, str], tmp_path_factory: pytest.TempPathFactory) -> Iterator[Stack]:
    folder = tmp_path_factory.mktemp("node")
    secrets_dir = folder / "secrets"
    secrets_dir.mkdir(mode=0o700)
    for name in PASSWORDS:
        (secrets_dir / f"{name}_password").write_text(secrets.token_urlsafe(32), encoding="utf-8")
    (secrets_dir / "tunnel_token").write_text("not-a-real-tunnel-token", encoding="utf-8")
    for scope in ("raw", "lake_write", "lake_read", "cdn", "exports_read", "exports_write"):
        (secrets_dir / f"r2_{scope}_access_key_id").write_text(scope)
        (secrets_dir / f"r2_{scope}_secret_access_key").write_text(secrets.token_hex(20))
    (secrets_dir / "healthcheck_url").write_text("https://public.test/ping")
    (secrets_dir / "backup_ping_url").write_text("https://public.test/ping")
    made = run(["age-keygen", "-o", str(secrets_dir / "backup_key")])
    assert made.returncode == 0, made.stderr
    certs = folder / "fixture"
    certs.mkdir(mode=0o755)
    (folder / "report-input").mkdir(mode=0o755)
    alt_names = (
        "DNS:public.test,DNS:data.gdeltproject.org,DNS:api.cloudflare.com,DNS:"
        + "0" * 32
        + ".r2.cloudflarestorage.com"
    )
    generated = run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-keyout",
            str(certs / "key.pem"),
            "-out",
            str(certs / "cert.pem"),
            "-subj",
            "/CN=public.test",
            "-addext",
            "subjectAltName=" + alt_names,
        ]
    )
    assert generated.returncode == 0, generated.stderr
    session = json.dumps(
        {
            "accessKeyId": "report",
            "secretAccessKey": secrets.token_hex(32),
            "sessionToken": secrets.token_urlsafe(32),
        }
    )
    (certs / "report-signer.json").write_text(session)
    (secrets_dir / "report_session").write_text(session)
    (secrets_dir / "r2_analytics_token").write_text("fixture-analytics")
    for pem in certs.iterdir():
        pem.chmod(0o444)
    for path in secrets_dir.iterdir():
        path.chmod(0o444)
    env_file = folder / "node.env"
    env_file.write_text(
        "\n".join(
            [
                f"GL_POSTGRES_IMAGE={images['postgres']}",
                f"GL_MIGRATE_IMAGE={images['migrate']}",
                f"GL_WORKER_IMAGE={images['worker']}",
                f"GL_EDGE_IMAGE={images['edge']}",
                "GL_NODE=paid",
                f"GL_SECRETS_DIR={secrets_dir}",
                "GL_NOW_JSON=https://public.test/now.json",
                f"GL_R2_ACCOUNT_ID={'0' * 32}",
                f"GL_TEST_FIXTURE={certs}",
                f"GL_REPORT_INPUT_DIR={folder / 'report-input'}",
                "",
            ]
        ),
        encoding="utf-8",
    )
    project = "gltest" + uuid.uuid4().hex[:10]
    driver = (
        run(["docker", "info", "--format", "{{.CgroupDriver}}"]).stdout.strip()
        if os.environ.get("GL_REPORT_MEMORY_LOG")
        else ""
    )
    if driver:
        group, ingest, _ = report_measure.paths(project, driver)
        (folder / "memory-compose.yaml").write_text(
            json.dumps(
                {
                    "services": {
                        "postgres": {"cgroup_parent": group},
                        **{x: {"cgroup_parent": ingest} for x in ("poll", "work", "publish")},
                    }
                }
            )
        )
    created = Stack(project=project, env_file=env_file, folder=folder, driver=driver)
    try:
        up = created.compose(
            "up", "--detach", "--wait", "--wait-timeout", "240", "postgres", "migrate", "poll",
            "work", "publish", "fixture", timeout=600,
        )  # fmt: skip
        assert up.returncode == 0, up.stdout + up.stderr + created.compose("logs").stdout
        yield created
    finally:
        created.compose("down", "--volumes", "--remove-orphans", timeout=180)


def wait_for(check: Callable[[], int], seconds: float = 60) -> int:
    deadline = time.monotonic() + seconds
    while True:
        value = check()
        if value or time.monotonic() > deadline:
            return value
        time.sleep(0.5)


def test_the_migration_runs_first_and_leaves_the_schema_applied(stack: Stack) -> None:
    (migrate,) = [c for c in stack.containers() if c["Service"] == "migrate"]
    assert migrate["State"] == "exited" and migrate["ExitCode"] == 0
    logs = stack.compose("logs", "--no-log-prefix", "migrate").stdout
    assert "Applied: 0001_ingest.sql" in logs
    versions = stack.psql("select version from public.schema_migrations order by version")
    assert versions.split() == ["0001", "0002", "0003"]


def test_the_poller_worker_and_publisher_are_connected_as_worker(stack: Stack) -> None:
    def sessions() -> int:
        found = stack.psql(
            "select count(*) from pg_stat_activity where usename = 'worker'"
            " and datname = 'globalens'"
        )
        return int(found) if int(found) >= 3 else 0

    assert wait_for(sessions) == 3
    running = sorted(c["Service"] for c in stack.containers() if c["State"] == "running")
    assert running == ["fixture", "poll", "postgres", "publish", "work"]


def test_arrow_gives_freed_memory_back_in_every_ingest_role(stack: Stack) -> None:
    """Its own allocator keeps what it freed, for each thread. That more than doubled a publisher
    that rebuilds a day, past its limit."""
    show = (
        "import os, pyarrow as pa;"
        "print(pa.default_memory_pool().backend_name, os.environ['MALLOC_ARENA_MAX'])"
    )
    for service in ("work", "publish"):
        found = stack.compose("exec", "-T", service, "python", "-c", show)
        assert found.stdout.split() == ["system", "1"], found.stderr


def test_nothing_is_published_and_nobody_is_root(stack: Stack) -> None:
    for container in stack.containers():
        # An image's EXPOSE shows here with published port 0; nothing may be bound to the host.
        publishers = cast("list[dict[str, Any]]", container.get("Publishers") or [])
        for publisher in publishers:
            assert publisher["PublishedPort"] == 0, (container["Name"], publisher)
        bound = run(["docker", "port", container["Name"]])
        assert bound.returncode == 0 and bound.stdout.strip() == "", container["Name"]
    expected = {
        "postgres": "999",
        "poll": "10001",
        "work": "10001",
        "publish": "10001",
        "fixture": "10001",
    }
    for container in stack.containers():
        if container["State"] != "running":
            continue
        uid = run(["docker", "exec", container["Name"], "id", "-u"]).stdout.strip()
        assert uid == expected[container["Service"]], container["Name"]


def test_no_password_is_in_any_container_configuration(stack: Stack) -> None:
    passwords = [
        (stack.folder / "secrets" / f"{name}_password").read_text(encoding="utf-8")
        for name in PASSWORDS
    ]
    for container in stack.containers():
        config = run(["docker", "inspect", container["Name"]]).stdout
        for password in passwords:
            assert password not in config, container["Name"]


def test_postgres_runs_with_this_repositorys_configuration(stack: Stack) -> None:
    assert stack.psql("show config_file") == "/etc/postgresql/postgresql.conf"
    assert stack.psql("show shared_buffers") == "256MB"
    assert stack.psql("show password_encryption") == "scram-sha-256"
    scores = stack.compose(
        "exec", "-T", "postgres", "sh", "-c",
        'cat /proc/1/oom_score_adj; for p in $(pgrep -f "^postgres: "); do'
        " cat /proc/$p/oom_score_adj; done",
    )  # fmt: skip
    postmaster, *backends = scores.stdout.split()
    assert postmaster == "-500"
    assert backends and set(backends) == {"0"}


def test_over_the_network_a_role_needs_its_password(stack: Stack) -> None:
    def connect(password: str) -> subprocess.CompletedProcess[str]:
        url = f"postgresql://worker:{password}@postgres:5432/globalens"
        return stack.compose("run", "--rm", "-T", "--no-deps", "--entrypoint", "psql", "migrate",
                             "-X", "-A", "-t", url, "-c", "select current_user")  # fmt: skip

    wrong = connect("not-the-password")
    assert wrong.returncode != 0
    assert "password authentication failed" in wrong.stderr
    right = connect((stack.folder / "secrets" / "worker_password").read_text(encoding="utf-8"))
    assert right.returncode == 0, right.stderr
    assert right.stdout.strip() == "worker"


def test_the_migration_step_runs_again_and_changes_nothing(stack: Stack) -> None:
    again = stack.compose("run", "--rm", "-T", "--no-deps", "migrate")
    assert again.returncode == 0, again.stdout + again.stderr
    assert "Applying" not in again.stdout
    versions = stack.psql("select version from public.schema_migrations order by version")
    assert versions.split() == ["0001", "0002", "0003"]


def test_cloudflared_starts_only_on_the_named_primary_with_a_current_epoch(
    stack: Stack,
) -> None:
    # Simulate an absent pointer without changing the real publisher’s objects.
    absent = stack.edge(pointer="missing")
    assert absent.returncode == REFUSED, absent.stdout + absent.stderr
    assert "cannot read now.json" in absent.stdout + absent.stderr
    assert "cloudflared version" not in absent.stdout

    # This node is primary in the committed prod.lock and both epochs are 0: it starts.
    assert wait_for(
        lambda: int(
            stack.psql("select count(*) from ingest.publish_pass where finished_at is not null")
        ),
        seconds=100,
    )
    allowed = stack.edge()
    assert allowed.returncode == 0, allowed.stdout + allowed.stderr
    assert "guard: cloudflared starts on node 'paid'" in allowed.stdout + allowed.stderr
    assert "cloudflared version" in allowed.stdout

    # Another node was promoted since: now.json carries a newer epoch than this database.
    stale = stack.edge(pointer="stale")
    assert stale.returncode == REFUSED, stale.stdout + stale.stderr
    assert "ledger epoch 0 and now.json at 1" in stale.stdout + stale.stderr
    assert "cloudflared version" not in stale.stdout

    # prod.lock names the other node primary.
    lock = stack.folder / "prod.lock"
    lock.write_text('primary = "free"\n', encoding="utf-8")
    override = stack.folder / "compose.free.yaml"
    override.write_text(
        f"services:\n  cloudflared:\n    volumes:\n      - {lock}:/etc/globalens/prod.lock:ro\n",
        encoding="utf-8",
    )
    other = stack.edge(override)
    assert other.returncode == REFUSED, other.stdout + other.stderr
    assert "prod.lock names 'free' primary" in other.stdout + other.stderr
    assert "cloudflared version" not in other.stdout


def test_cloudflared_reads_its_token_from_the_secret_file(stack: Stack) -> None:
    assert wait_for(
        lambda: int(
            stack.psql("select count(*) from ingest.publish_pass where finished_at is not null")
        ),
        seconds=100,
    )
    done = stack.compose("run", "--rm", "-T", "--no-deps", "cloudflared",
                         "cloudflared", "tunnel", "--no-autoupdate", "run")  # fmt: skip
    # The fake token is refused by cloudflared itself, before it opens any connection.
    assert done.returncode != 0
    assert "Provided Tunnel token is not valid" in done.stdout + done.stderr


def test_real_two_stream_publication_and_restart(stack: Stack) -> None:
    def sequence() -> int:
        return int(
            stack.psql(
                "select coalesce(max(seq), 0) from ingest.publish_pass"
                " where finished_at is not null"
            )
        )

    first = wait_for(sequence, seconds=110)
    assert first, stack.compose("logs", "--tail", "20", "poll", "work", "publish").stdout
    assert (
        stack.psql("select count(*) from ingest.interval where state='published' and rows > 0")
        == "2"
    )
    pointer = json.loads(stack.public("now.json"))
    assert pointer["seq"] == first
    manifest = stack.psql("select manifest_key from ingest.publish_pass where seq = " + str(first))
    assert hashlib.sha256(stack.public(manifest.removeprefix("cdn/"))).hexdigest()[:32] in manifest
    assert int(stack.public("ping-count")) >= 1
    restarted = stack.compose("restart", "publish")
    assert restarted.returncode == 0, restarted.stderr
    assert wait_for(lambda: int(sequence() > first))
    assert json.loads(stack.public("now.json"))["seq"] > first
    assert int(stack.public("ping-count")) >= 2


def test_guarded_daily_report_roles_and_signed_public_delivery(stack: Stack) -> None:
    assert wait_for(
        lambda: int(
            stack.psql("select count(*) from ingest.publish_pass where finished_at is not null")
        ),
        seconds=110,
    )
    overlay = stack.folder / "report-trust.yaml"
    services: dict[str, dict[str, Any]] = {
        name: {
            "environment": {
                "SSL_CERT_FILE": "/fixture-cert.pem",
                "AWS_CA_BUNDLE": "/fixture-cert.pem",
                "NO_PROXY": "*",
            },
            "volumes": ["${GL_TEST_FIXTURE:?}/cert.pem:/fixture-cert.pem:ro"],
        }
        for name in ("report-generate", "report-deliver", "report-observe")
    }
    if stack.driver:
        report_group = report_measure.paths(stack.project, stack.driver)[2]
        for settings in services.values():
            settings["cgroup_parent"] = report_group
    overlay.write_text(json.dumps({"services": services}))
    reports = COMPOSE.with_name("reports.yaml")
    docker = shutil.which("docker")
    assert docker
    # Drive the unchanged production host entrypoint with an isolated project, local
    # credentials, internal DNS and test CA. Only the Compose selection is substituted.
    tool_bin = stack.folder / "tools"
    tool_bin.mkdir()
    wrapper = tool_bin / "docker"
    prefix = [
        docker,
        "compose",
        "-p",
        stack.project,
        "--env-file",
        str(stack.env_file),
        "-f",
        str(COMPOSE),
        "-f",
        str(reports),
        "-f",
        str(OVERRIDE),
        "-f",
        str(overlay),
    ]
    wrapper.write_text(
        "#!/usr/bin/env python3\nimport os,sys\n"
        + f"prefix={prefix!r}\n"
        + 'os.execv(prefix[0],prefix+sys.argv[sys.argv.index("run"):])\n'
    )
    wrapper.chmod(0o700)
    runtime = stack.folder / "runtime"
    runtime.mkdir(mode=0o700)
    env = {
        **os.environ,
        "PATH": str(tool_bin) + ":" + os.environ["PATH"],
        "RUNTIME_DIRECTORY": str(runtime),
    }
    image = run(
        [
            "docker",
            "inspect",
            stack.compose("ps", "-q", "work").stdout.strip(),
            "--format",
            "{{.Config.Image}}",
        ]
    ).stdout.strip()
    with report_measure.observer(
        ROOT, stack.folder, stack.project, image, stack.driver, run, wait_for
    ):
        for iteration in range(2):
            if iteration:
                evidence = {
                    "through": datetime.now(UTC).date().isoformat(),
                    "currency": "USD",
                    "charges_cents": {"node": 377},
                }
                (stack.folder / "report-input" / "cost.json").write_text(json.dumps(evidence))
            done = run([str(ROOT / "deploy/systemd/run-reports.sh")], environ=env, timeout=240)
            assert done.returncode == 0, done.stderr
            assert not list(runtime.iterdir())
            cost = json.loads(stack.public("cost.json"))
            assert cost["charges_cents"]["node"] == (377 if iteration else None)
            stats = json.loads(stack.public("stats.json"))
            assert stats["v"] == 1 and set(stats["streams"]) == {"english", "translated"}

    prior_cost = stack.public("cost.json")
    prior_stats = json.loads(stack.public("stats.json"))["generated_at"]
    (stack.folder / "report-input" / "cost.json").write_text("{")
    failed = run([str(ROOT / "deploy/systemd/run-reports.sh")], environ=env, timeout=240)
    assert failed.returncode == 1 and "generate cost unavailable" in failed.stderr
    assert stack.public("cost.json") == prior_cost
    assert json.loads(stack.public("stats.json"))["generated_at"] > prior_stats


def test_a_deleted_database_comes_back_from_the_backup_and_the_journal(stack: Stack) -> None:
    """The volume is deleted, and nobody does anything but start the stack again. Last in the
    file: every test above uses the first database."""

    def published() -> str:
        return stack.psql(
            "select stream, stamp, seq, md5, rows, parquet_key from ingest.interval"
            " where state = 'published' order by stamp, stream"
        )

    def newest() -> int:
        return int(
            stack.psql(
                "select coalesce(max(seq), 0) from ingest.publish_pass"
                " where finished_at is not null"
            )
        )

    assert wait_for(newest)
    backup = stack.compose("run", "--rm", "--no-deps", "--pull", "never", "-T", "backup")
    assert backup.returncode == 0, backup.stdout + backup.stderr
    assert "backed up" in backup.stderr
    assert len(published().splitlines()) == 2
    # One more pass after the backup: a publisher that starts makes one.
    before = newest()
    assert stack.compose("restart", "publish").returncode == 0
    assert wait_for(lambda: int(newest() > before))

    shown = published()
    stopped = stack.compose("rm", "--stop", "--force", "poll", "work", "publish", "postgres")
    assert stopped.returncode == 0, stopped.stderr
    pointer = json.loads(stack.public("now.json"))
    volume = run(["docker", "volume", "rm", f"{stack.project}_pgdata"])
    assert volume.returncode == 0, volume.stderr

    up = stack.compose(
        "up", "--detach", "--wait", "--wait-timeout", "240", "postgres", "migrate", "publish",
        timeout=600,
    )  # fmt: skip
    logs = stack.compose("logs", "--no-log-prefix", "publish").stdout
    assert up.returncode == 0, up.stderr + logs
    assert wait_for(lambda: int("guard: rebuilt" in publish_logs(stack))), publish_logs(stack)
    assert "from the backup of" in publish_logs(stack)
    # The restored rows are the published ones, and the new pass published none of them again.
    assert wait_for(lambda: int(newest() > pointer["seq"])), publish_logs(stack)
    assert json.loads(stack.public("now.json"))["seq"] > pointer["seq"]
    assert published() == shown
    started = stack.compose("up", "--detach", "--no-deps", "poll", "work")
    assert started.returncode == 0, started.stderr


def publish_logs(stack: Stack) -> str:
    done = stack.compose("logs", "--no-log-prefix", "publish")
    return done.stdout + done.stderr
