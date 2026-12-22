"""Restart the ingest roles over a full real day, under the node's own memory limits.

    uv run --no-sync python bench/capacity/restart.py /path/to/gkg-week --tag TAG \
        --caps-mib 48 284 168 [--no-swap] [--ledger metrics/ledger.jsonl]

`run.py` warms two hours. A publisher that restarts has to rebuild 24, and that is what the
kernel killed. This run writes a day of real intervals into a fresh ledger as published and
sealed, then starts the poller, the worker and the publisher cold, all at once: the publisher
rebuilds the day while the worker loads the busiest hour of the week behind it, and then
compacts that hour. PostgreSQL runs in its own container under its own limit throughout. The
stores are the signed local HTTPS server of the transfer profile, so the S3 clients count.

Each container's peak is the kernel's own (`memory.peak` of its cgroup). Lake files are built
once, into --lake-cache, outside the measurement. README.md in this directory has the rest.
"""

import argparse
import hashlib
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
import uuid
from concurrent.futures import ProcessPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run import FILENAME, HERE, ROOT, run, wait_for
from transfer import prepare, summarize

HOURS = 24
Q = timedelta(minutes=15)
ROLES = ("poll", "work", "publish")
SUFFIX = {"english": ".gkg.csv.zip", "translated": ".translation.gkg.csv.zip"}


def build_lake(job: tuple[str, str, str, str]) -> dict[str, Any]:
    """One interval's lake files, from the cache or built as tier 1 builds them."""
    from io import BytesIO
    from zipfile import ZipFile

    from gdelt import Stream, parse_gkg
    from worker import lake
    from worker.ledger import keys

    source, stream, stamp, cache = job
    data = Path(source).read_bytes()
    note = Path(cache) / (hashlib.sha256(data).hexdigest() + ".json")
    if note.is_file():
        return json.loads(note.read_bytes())
    with ZipFile(BytesIO(data)) as archive:
        parsed = parse_gkg(archive.read(archive.namelist()[0]))
    facts, display = lake.build(parsed.rows, parsed.stats)
    names = keys.lake_keys(Stream(stream), datetime.fromisoformat(stamp), facts, display)
    for name, body in zip(names, (facts, display), strict=True):
        path = Path(cache) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
    row: dict[str, Any] = {
        "stream": stream,
        "stamp": stamp,
        "facts": names[0],
        "display": names[1],
        "rows": len(parsed.rows),
    }
    note.write_text(json.dumps(row))
    return row


def select(folder: Path) -> tuple[datetime, dict[str, Any], list[tuple[str, str, Path]]]:
    """The hour of the largest ZIP that has a full day before it: that hour's listings, and the
    files of the day."""
    files = {p.name: p for p in folder.glob("*.zip") if FILENAME.fullmatch(p.name)}

    def name(stream: str, stamp: datetime) -> str:
        return f"{stamp:%Y%m%d%H%M%S}{SUFFIX[stream]}"

    for path in sorted(files.values(), key=lambda p: p.stat().st_size, reverse=True):
        hour = datetime.strptime(path.name[:10], "%Y%m%d%H").replace(tzinfo=UTC)
        stamps = [hour + i * Q for i in range(-4 * HOURS, 4)]
        if all(name(s, at) in files for at in stamps for s in SUFFIX):
            break
    else:
        raise ValueError("no hour of the fixture has a complete day before it")
    live: dict[str, Any] = {}
    for at in stamps[-4:]:
        for stream in SUFFIX:
            data = files[name(stream, at)].read_bytes()
            md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
            live[name(stream, at)] = {"bytes": len(data), "md5": md5}
    day = [(s, at.isoformat(), files[name(s, at)]) for at in stamps[:-4] for s in SUFFIX]
    return hour, live, day


def inspect(cid: str) -> dict[str, Any]:
    return json.loads(run(["docker", "inspect", cid, "--format", "{{json .State}}"]))


def cgroup(cid: str) -> dict[str, Any]:
    """The kernel's counters for one running container, read from inside it."""
    names = ("memory.peak", "memory.swap.peak", "memory.max", "memory.swap.max")
    text = run(
        ["docker", "exec", cid, "sh", "-c",
         f"cd /sys/fs/cgroup && head -n1 {' '.join(names)} | grep -v '^==>' | grep . ;"
         " cat memory.events"]
    ).split()  # fmt: skip
    values = [v if v == "max" else int(v) for v in text[:4]]
    events = dict(zip(text[4::2], map(int, text[5::2]), strict=True))
    return {**dict(zip(names, values, strict=True)), "events": events}


def measure(args: argparse.Namespace, images: dict[str, str]) -> dict[str, Any]:
    hour, live, day = select(args.fixtures)
    signature = hashlib.sha256("\n".join(sorted(p.name for _, _, p in day)).encode()).hexdigest()
    args.lake_cache.mkdir(parents=True, exist_ok=True)
    cache = str(args.lake_cache.resolve())
    with ProcessPoolExecutor(4) as pool:
        rows = list(pool.map(build_lake, [(str(p), s, at, cache) for s, at, p in day]))
    print(f"{len(rows)} intervals in the lake", file=sys.stderr, flush=True)
    project = "glcapacity" + uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix=project) as temp:
        root = Path(temp).resolve()
        state, secret_dir = root / "state", root / "secrets"
        for folder in (state, secret_dir):
            folder.mkdir()
        state.chmod(0o777)
        fixture = {"hour": hour.isoformat(), "files": live, "day": rows}
        (state / "fixture.json").write_text(json.dumps(fixture))
        for role in ("postgres", "migrator", "worker", "readonly"):
            (secret_dir / f"{role}_password").write_text(secrets.token_urlsafe(32))
        (secret_dir / "tunnel_token").write_text("unused")
        for path in secret_dir.iterdir():
            path.chmod(0o444)
        env = {
            **os.environ,
            **images,
            **{
                f"CAPACITY_{r.upper()}_MIB": str(n)
                for r, n in zip(ROLES, args.caps_mib, strict=True)
            },
            **{
                f"CAPACITY_{r.upper()}_MEMSWAP": str(n if args.no_swap else 2 * n)
                for r, n in zip(ROLES, args.caps_mib, strict=True)
            },
            "GL_NODE": "benchmark",
            "GL_NOW_JSON": "/data/store/cdn/now.json",
            "GL_SECRETS_DIR": str(secret_dir),
            "CAPACITY_BENCH": str(HERE),
            "CAPACITY_STATE": str(state),
            "CAPACITY_FIXTURES": str(args.fixtures.resolve()),
            "CAPACITY_LAKE": cache,
            "CAPACITY_GROUP": args.group_parent,
            "CAPACITY_CGROUP_PATH": "/sys/fs/cgroup",  # the observer of run.py does not run here
            **prepare(root),
        }  # fmt: skip
        command = ["docker", "compose", "-p", project]
        for file in ("compose.yaml", "transfer.yaml", "restart.yaml"):
            command += ["-f", str(HERE / file)]
        command[4:4] = ["-f", str(ROOT / "deploy/compose/node-paid/compose.yaml")]

        def compose(*rest: str, timeout: int = 300) -> str:
            return run([*command, *rest], env=env, timeout=timeout)

        try:
            compose("up", "-d", "--pull", "never", "--wait", "postgres", "storage")
            compose("run", "--rm", "-T", "seed")
            started = time.monotonic()
            compose("up", "-d", "--pull", "never", *ROLES)
            ids = {role: compose("ps", "-aq", role) for role in (*ROLES, "postgres")}
            killed: list[str] = []

            def finished() -> bool:
                for role, cid in ids.items():
                    now = inspect(cid)
                    if now["Running"]:
                        continue
                    if not now["OOMKilled"]:
                        raise RuntimeError(f"{role} stopped with status {now['ExitCode']}")
                    killed.append(role)
                return bool(killed) or (state / "done").exists()

            seconds: dict[str, float] = {}
            wait_for(finished, "the restarted roles", 900)
            seconds["all"] = round(time.monotonic() - started, 1)
            result: dict[str, Any] = {
                "hours_rebuilt": HOURS,
                "live_hour": hour.isoformat(),
                "day_sha256": signature,
                "seconds": seconds,
                "limits_mib": dict(zip(ROLES, args.caps_mib, strict=True)),
                "swap_allowed": not args.no_swap,
                "oom_killed": killed,
                "roles": {r: cgroup(c) for r, c in ids.items() if r not in killed},
            }
            if not killed:
                result["output"] = json.loads((state / "done").read_text())
                result["transfers"] = summarize(state / "transfers.jsonl")
            return result
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            print(compose("logs", "--tail", "20"), file=sys.stderr)
            raise
        finally:
            compose("down", "-v", "--remove-orphans", "--timeout", "2")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--caps-mib", type=int, nargs=3, required=True)
    parser.add_argument("--no-swap", action="store_true")
    parser.add_argument("--lake-cache", type=Path, required=True, help="outside the repository")
    parser.add_argument("--source", help="the commit the image was built from, if not HEAD")
    parser.add_argument("--ledger", type=Path)
    args = parser.parse_args()
    info = json.loads(run(["docker", "info", "--format", "{{json .}}"]))
    args.group_parent = (
        "globalensbench.slice" if info["CgroupDriver"] == "systemd" else "/globalensbench"
    )
    tags = {n: f"globalens/{n}:{args.tag}" for n in ("postgres", "migrate", "worker")}
    images = {f"GL_{n.upper()}_IMAGE": tag for n, tag in tags.items()}
    images["GL_EDGE_IMAGE"] = images["GL_WORKER_IMAGE"]  # interpolation only
    result = measure(args, images)
    result["engine"] = {
        k: info[k] for k in ("Architecture", "MemTotal", "KernelVersion", "ServerVersion")
    }
    result["worker_image"] = run(
        ["docker", "image", "inspect", tags["worker"], "--format", "{{.Id}}"]
    )
    killed = result["oom_killed"]
    line = {
        "metric": "restart_oom_kills" if killed else "restart_publisher_memory_peak_bytes",
        "value": len(killed) if killed else result["roles"]["publish"]["memory.peak"],
        "unit": "kills" if killed else "bytes",
        "ci": None,
        "commit": args.source or run(["git", "rev-parse", "HEAD"]),
        "dataset_version": "gkg-day:" + result["day_sha256"],
        "script": "bench/capacity/restart.py",
        "ts": datetime.now(UTC).isoformat(timespec="seconds"),
        "label": "measured",
        "source": "production",
        "detail": result,
    }
    print(json.dumps(line, indent=2), flush=True)
    if args.ledger:
        with args.ledger.open("a", encoding="utf-8") as entries:
            entries.write(json.dumps(line, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
