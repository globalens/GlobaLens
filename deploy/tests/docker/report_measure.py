"""Optional cgroup v2 measurement for the signed one-worker report fixture only."""

import json
import os
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path
from typing import Any


def paths(project: str, driver: str) -> tuple[str, str, str]:
    if driver == "systemd":
        return f"{project}.slice", f"{project}-ingest.slice", f"{project}-jobs.slice"
    if driver == "cgroupfs":
        return f"/{project}", f"/{project}/ingest", f"/{project}/jobs"
    raise ValueError("requires a local cgroup v2 Docker engine")


@contextmanager
def observer(
    root: Path,
    folder: Path,
    project: str,
    image: str,
    driver: str,
    run: Callable[..., Any],
    wait_for: Callable[..., int],
) -> Generator[None]:
    output = os.environ.get("GL_REPORT_MEMORY_LOG")
    if not output:
        yield
        return
    top, ingest, jobs = paths(project, driver)
    top = "/sys/fs/cgroup/" + top.strip("/")
    name = project + "-report-memory"
    state = folder / "report-memory"
    state.mkdir()
    state.chmod(0o777)  # private test parent; probe runs as 10001
    mount = str(root / "bench/capacity/report_probe.py") + ":/probe.py:ro"
    launched = run(
        [
            "docker",
            "run",
            "--detach",
            "--name",
            name,
            "--network",
            "none",
            "--read-only",
            "--cgroupns",
            "host",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "-v",
            "/sys/fs/cgroup:/sys/fs/cgroup:ro",
            "-v",
            str(state) + ":/state",
            "-v",
            mount,
            "--entrypoint",
            "python",
            image,
            "/probe.py",
            top,
            top + "/" + Path(ingest).name,
            top + "/" + Path(jobs).name,
        ]
    )
    assert launched.returncode == 0, launched.stderr
    try:
        assert wait_for(lambda: int((state / "ready").exists()))
        yield
        (state / "stop").touch()
        assert run(["docker", "wait", name], timeout=30).stdout.strip() == "0"
        result = json.loads(run(["docker", "logs", name]).stdout)
        assert (
            result["jobs_samples"] > 0
            and result["sampled_total_bytes"] > result["sampled_jobs_bytes"] > 0
        )
        assert int(result["memory_events"]["oom_kill"]) == 0
        image_info = run(
            ["docker", "image", "inspect", image, "--format", "{{.Id}} {{.Architecture}}"]
        )
        engine = run(
            [
                "docker",
                "info",
                "--format",
                "{{.ServerVersion}} {{.CgroupDriver}} {{.KernelVersion}}",
            ]
        )
        assert image_info.returncode == engine.returncode == 0
        result["worker_image"] = image_info.stdout.strip()
        result["engine"] = engine.stdout.strip()
        Path(output).write_text(json.dumps(result, sort_keys=True) + "\n")
    finally:
        run(["docker", "rm", "-f", name])
