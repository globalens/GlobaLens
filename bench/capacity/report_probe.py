"""Sample simultaneous cgroup v2 charges for one guarded report run on the local node."""

import json
import sys
import time
from pathlib import Path


def main() -> None:
    group, ingest, jobs = map(Path, sys.argv[1:])
    state = Path("/state")
    measured = {
        "sampled_total_bytes": 0,
        "sampled_jobs_bytes": 0,
        "sampled_ingest_bytes": 0,
        "kernel_jobs_peak_bytes": 0,
        "jobs_samples": 0,
        "samples": 0,
        "max_sample_gap_ms": 0.0,
    }
    last = time.monotonic()
    (state / "ready").touch()
    while not (state / "stop").exists():
        start = time.monotonic()
        measured["max_sample_gap_ms"] = max(measured["max_sample_gap_ms"], (start - last) * 1000)
        last = start
        total = int((group / "memory.current").read_text())
        core = int((ingest / "memory.current").read_text())
        try:
            active = dict(
                line.split() for line in (jobs / "cgroup.events").read_text().splitlines()
            )
            light = int((jobs / "memory.current").read_text()) if active["populated"] == "1" else 0
            kernel_jobs = int((jobs / "memory.peak").read_text())
        except FileNotFoundError:
            light = kernel_jobs = 0
        measured["samples"] += 1
        if light and core:
            measured["jobs_samples"] += 1
            measured["sampled_total_bytes"] = max(measured["sampled_total_bytes"], total)
            measured["sampled_jobs_bytes"] = max(measured["sampled_jobs_bytes"], light)
            measured["sampled_ingest_bytes"] = max(measured["sampled_ingest_bytes"], core)
            measured["kernel_jobs_peak_bytes"] = max(
                measured["kernel_jobs_peak_bytes"], kernel_jobs
            )
        time.sleep(0.02)
    print(
        json.dumps(
            measured
            | {
                "kernel_node_peak_since_boot_bytes": int((group / "memory.peak").read_text()),
                "memory_events": dict(
                    line.split() for line in (group / "memory.events").read_text().splitlines()
                ),
            }
        )
    )


if __name__ == "__main__":
    main()
