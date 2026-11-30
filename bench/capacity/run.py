"""Run the offline, real-data ingest capacity benchmark. See README.md in this directory."""

import argparse
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FILENAME = re.compile(r"(\d{14})(?:\.translation)?\.gkg\.csv\.zip")


def fixture_hours(folder: Path) -> dict[str, Any]:
    files = sorted(p for p in folder.glob("*.zip") if FILENAME.fullmatch(p.name))
    if not files:
        raise ValueError("no GKG fixture ZIPs")
    largest = max(files, key=lambda f: f.stat().st_size)
    hour = datetime.strptime(largest.name[:10], "%Y%m%d%H").replace(tzinfo=UTC)
    selected: dict[str, dict[str, int | str]] = {}
    signature = hashlib.sha256()
    for minutes in range(-60, 60, 15):
        stamp = (hour + timedelta(minutes=minutes)).strftime("%Y%m%d%H%M%S")
        for suffix in (".gkg.csv.zip", ".translation.gkg.csv.zip"):
            name = stamp + suffix
            path = folder / name
            if not path.is_file():
                raise ValueError(f"incomplete fixture window: missing {name}")
            data = path.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            signature.update(f"{name}\t{digest}\n".encode("ascii"))
            selected[name] = {
                "bytes": len(data),
                "md5": hashlib.md5(data, usedforsecurity=False).hexdigest(),
            }
    return {
        "hour": hour.isoformat(),
        "sha256": signature.hexdigest(),
        "largest_zip_bytes": largest.stat().st_size,
        "files": selected,
    }


def run(args: list[str], *, env: dict[str, str] | None = None, timeout: int = 180) -> str:
    result = subprocess.run(
        args, cwd=ROOT, env=env, text=True, capture_output=True, timeout=timeout
    )
    if result.returncode:
        print(result.stderr, file=sys.stderr)
        result.check_returncode()
    return result.stdout.strip()


def wait_for(predicate: Callable[[], bool], describe: str, seconds: int = 240) -> None:
    end = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= end:
            raise TimeoutError(describe)
        time.sleep(0.1)


class RoleOOM(RuntimeError):
    def __init__(self, role: str) -> None:
        super().__init__(f"{role} stopped: Docker reports OOMKilled")
        self.role = role


def profile(
    folder: Path,
    fixture: dict[str, Any],
    images: dict[str, str],
    driver: str,
    workers: int,
    caps: list[int],
    no_swap: bool,
    transfer: bool = False,
    restart_roles: bool = False,
) -> dict[str, Any]:
    project = "glcapacity" + uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix=project) as temp:
        folder_temp = Path(temp).resolve()
        state = folder_temp / "state"
        state.mkdir()
        state.chmod(0o777)  # inside a mode-0700 parent; benchmark UID 10001 writes markers here
        (state / "fixture.json").write_text(json.dumps(fixture))
        secret_dir = folder_temp / "secrets"
        secret_dir.mkdir()
        for key in (
            "postgres_password",
            "migrator_password",
            "worker_password",
            "readonly_password",
            "tunnel_token",
        ):
            path = secret_dir / key
            path.write_text(secrets.token_urlsafe(32))
            path.chmod(0o444)
        parent = f"{project}.slice" if driver == "systemd" else f"/{project}"
        env = {
            **os.environ,
            **images,
            **{
                f"CAPACITY_{role}_MEMSWAP": str(n if no_swap else 2 * n)
                for role, n in zip(("POLL", "WORK", "PUBLISH"), caps, strict=True)
            },
            **{
                f"CAPACITY_{role}_MIB": str(n)
                for role, n in zip(("POLL", "WORK", "PUBLISH"), caps, strict=True)
            },
            "GL_NODE": "benchmark",
            "GL_R2_ACCOUNT_ID": "0" * 32,  # interpolation only; local replay has no R2 mounts
            "GL_NOW_JSON": "/data/store/cdn/now.json",
            "GL_SECRETS_DIR": str(secret_dir),
            "CAPACITY_BENCH": str(HERE),
            "CAPACITY_STATE": str(state),
            "CAPACITY_FIXTURES": str(folder),
            "CAPACITY_GROUP": parent,
            "CAPACITY_CGROUP_PATH": "/sys/fs/cgroup/" + parent.strip("/"),
        }
        command = [
            "docker",
            "compose",
            "-p",
            project,
            "-f",
            "deploy/compose/node-paid/compose.yaml",
            "-f",
            str(HERE / "compose.yaml"),
        ]

        if transfer:
            from transfer import prepare

            env.update(prepare(folder_temp))
            command += ["-f", str(HERE / "transfer.yaml")]

        def compose(*args: str) -> str:
            return run([*command, *args], env=env)

        settings: dict[str, Any] = {
            "store": "local HTTPS with bucket-scoped R2 clients" if transfer else "local folder",
            "workers": workers,
            "swap_allowed": not no_swap,
            "limits_mib": dict(zip(("poll", "work", "publish"), caps, strict=True)),
        }
        if transfer:
            settings["restart_roles_after_first_hour"] = restart_roles

        try:
            compose(
                "up",
                "-d",
                "--pull",
                "never",
                "--wait",
                "--scale",
                f"work={workers}",
                "poll",
                "work",
                "publish",
            )
            ids: dict[str, str] = {}
            for role in ("poll", "publish", "work"):
                for i, cid in enumerate(compose("ps", "-q", role).splitlines(), start=1):
                    ids[role if role != "work" else f"work{i}"] = cid
            if len(ids) != workers + 2:
                raise RuntimeError("unexpected number of ingest containers")
            (state / "ids.json").write_text(json.dumps(ids))
            compose("up", "-d", "--no-deps", "observer")
            wait_for(lambda: (state / "observing").exists(), "observer startup", 15)
            durations: dict[int, float] = {}
            next_health_check = 0.0
            for stage in (1, 2, 3):
                start = time.monotonic()
                (state / f"stage-{stage}").touch()

                def published(stage: int = stage) -> bool:
                    nonlocal next_health_check
                    if time.monotonic() >= next_health_check or (state / "failed").exists():
                        next_health_check = time.monotonic() + 2
                        for name, row in zip(
                            ids,
                            run(
                                [
                                    "docker",
                                    "inspect",
                                    "--format",
                                    "{{.State.Running}} {{.State.OOMKilled}}",
                                    *ids.values(),
                                ]
                            ).splitlines(),
                            strict=True,
                        ):
                            if row == "false true":
                                raise RoleOOM(name)
                            if row.split()[0] != "true":
                                raise RuntimeError(f"{name} stopped: Running OOMKilled = {row}")
                    if (state / "failed").exists():
                        raise RuntimeError("a benchmark role stopped; see the container logs")
                    return (state / f"published-{stage}").exists()

                wait_for(published, f"phase {stage} publication")
                durations[stage] = round(time.monotonic() - start, 3)
                if restart_roles and stage == 1:
                    (state / "restart-clients").touch()
                    wait_for(
                        lambda: all(
                            (state / f"restarted-{r}").exists() for r in ("work", "publish")
                        ),
                        "fresh client processes after first hour",
                        30,
                    )
            # Keep the roles and their cgroups alive until the observer reads exact kernel peaks.
            (state / "stop-observing").touch()
            wait_for(lambda: (state / "memory.json").is_file(), "observer result", 10)
            memory = json.loads((state / "memory.json").read_bytes())
            verified = json.loads(compose("run", "--rm", "-T", "--no-deps", "verify"))
            if transfer:
                from transfer import summarize

                settings["transfers"] = summarize(state / "transfers.jsonl")
            return {
                **settings,
                "stage_seconds": durations,
                "memory": memory,
                "output": verified,
            }
        except RoleOOM as exc:
            # A dead role's cgroup already disappeared. The surviving roles keep the parent alive.
            # Read its kernel counters in a fresh observer, independently of the sampling process.
            group = json.loads(
                compose(
                    "run",
                    "--rm",
                    "--no-deps",
                    "-T",
                    "--entrypoint",
                    "python",
                    "observer",
                    "-c",
                    "import json,sys; sys.path.insert(0, '/bench'); "
                    "from observe import GROUP,peak; print(json.dumps(peak(GROUP)))",
                )
            )
            if not group["events"]["oom_kill"]:
                raise RuntimeError("Docker reported OOM without a matching cgroup kill") from exc
            print(str(exc), file=sys.stderr)
            return {
                **settings,
                "outcome": "incomplete",
                "oom_killed_role": exc.role,
                "group_before_cleanup": group,
            }
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            if (state / "partial.json").is_file():
                print(
                    "Group counters before cleanup:",
                    (state / "partial.json").read_text(),
                    file=sys.stderr,
                )
            print(
                compose("logs", "--tail", "16", "poll", "work", "publish", "observer"),
                file=sys.stderr,
            )
            raise
        finally:
            compose("down", "-v", "--remove-orphans", "--timeout", "2")


def record(result: dict[str, Any], ledger: Path) -> None:
    dataset = "gkg-two-hours:" + result["fixture"]["sha256"]
    base = {
        "ci": None,
        "commit": run(["git", "rev-parse", "HEAD"]),
        "dataset_version": dataset,
        "script": "bench/capacity/run.py",
        "ts": datetime.now(UTC).isoformat(timespec="seconds"),
        "label": "measured",
        "source": "production",
        "metric": "ingest_group_memory_peak_bytes",
        "unit": "bytes",
    }
    with ledger.open("a", encoding="utf-8") as entries:
        for profile in result["profiles"]:
            detail = {
                "store": "local folder",
                "engine": result["engine"],
                "images": result["images"],
                "fixture": result["fixture"],
                **profile,
            }
            if "oom_killed_role" in profile:
                measured = {
                    "metric": "ingest_group_oom_kills",
                    "unit": "kills",
                    "value": profile["group_before_cleanup"]["events"]["oom_kill"],
                }
            else:
                measured = {"value": profile["memory"]["kernel_peak"]}
            line = {**base, **measured, "detail": detail}
            print(json.dumps(line, sort_keys=True), file=entries)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("--tag", required=True, help="existing local benchmark images' tag")
    parser.add_argument("--workers", nargs="+", type=int, choices=(1, 2), default=[1, 2])
    parser.add_argument(
        "--caps-mib",
        type=int,
        nargs=3,
        default=[1024, 1024, 1024],
        metavar=("POLL", "WORK", "PUBLISH"),
        help="per-container ceilings in MiB; a worker ceiling applies to each replica",
    )
    parser.add_argument(
        "--no-swap",
        action="store_true",
        help="set each RAM-plus-swap ceiling equal to its RAM ceiling",
    )
    parser.add_argument(
        "--ledger",
        type=Path,
        help="append verified results, including confirmed OOM kills, to the metrics ledger",
    )
    parser.add_argument(
        "--transfer", action="store_true", help="use the R2 adapter with a local TLS server"
    )
    parser.add_argument(
        "--restart-roles",
        action="store_true",
        help="restart both client processes after the first hour",
    )
    args = parser.parse_args()
    if args.restart_roles and (not args.transfer or args.workers != [1]):
        parser.error("--restart-roles requires --transfer --workers 1")
    host = os.environ.get("DOCKER_HOST")
    if not host or os.environ.get("DOCKER_CONTEXT"):
        host = run(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])
    if not host.startswith("unix://"):
        parser.error("this benchmark requires a local Docker Unix socket")
    if min(args.caps_mib) <= 0:
        parser.error("all memory ceilings must be positive")
    info = json.loads(run(["docker", "info", "--format", "{{json .}}"]))
    if info["CgroupVersion"] != "2" or info["CgroupDriver"] not in ("cgroupfs", "systemd"):
        raise SystemExit("a local cgroup-v2 Docker engine is required")
    parts = ("postgres", "migrate", "worker")
    tags = {name: f"globalens/{name}:{args.tag}" for name in parts}
    images = {f"GL_{name.upper()}_IMAGE": tag for name, tag in tags.items()}
    images["GL_EDGE_IMAGE"] = images["GL_WORKER_IMAGE"]  # required interpolation; edge never runs
    image_ids = {
        name: run(["docker", "image", "inspect", tag, "--format", "{{.Id}} {{.Architecture}}"])
        for name, tag in tags.items()
    }
    fixture = fixture_hours(args.fixtures)
    result: dict[str, Any] = {
        "engine": {
            k: info[k]
            for k in (
                "Architecture",
                "MemTotal",
                "KernelVersion",
                "ServerVersion",
                "CgroupDriver",
            )
        },
        "images": image_ids,
        "fixture": {k: v for k, v in fixture.items() if k != "files"},
        "profiles": [
            profile(
                args.fixtures.resolve(),
                fixture,
                images,
                info["CgroupDriver"],
                n,
                args.caps_mib,
                args.no_swap,
                args.transfer,
                args.restart_roles,
            )
            for n in args.workers
        ],
    }
    if args.ledger:
        record(result, args.ledger)
    print(json.dumps(result, indent=2), flush=True)
    if any("oom_killed_role" in p for p in result["profiles"]):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
