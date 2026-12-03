"""Sample only the selected ingest cgroups from a separate, uncharged container."""

import json
import time
from pathlib import Path
from typing import Any

STATE = Path("/state")
GROUP = Path("/measured")


def values(path: Path) -> dict[str, int]:
    return {
        key: int(value) for key, value in (line.split() for line in path.read_text().splitlines())
    }


def sample(groups: dict[str, Path]) -> dict[str, Any]:
    roles: dict[str, dict[str, int]] = {}
    for name, path in groups.items():
        current = int((path / "memory.current").read_text())
        stats = values(path / "memory.stat")
        roles[name] = {
            "current": current,
            "without_inactive_file": current - min(current, stats["inactive_file"]),
            "anon": stats["anon"],
            "file": stats["file"],
            "swap": int((path / "memory.swap.current").read_text()),
        }
    result = {k: sum(role[k] for role in roles.values()) for k in next(iter(roles.values()))}
    return {**result, "roles": roles}


def peak(group: Path) -> dict[str, Any]:
    return {
        "kernel_peak": int((group / "memory.peak").read_text()),
        "events": values(group / "memory.events"),
        "memory.max": (group / "memory.max").read_text().strip(),
        "memory.swap.max": (group / "memory.swap.max").read_text().strip(),
    }


def main() -> None:
    from control import stage as current_stage

    ids: dict[str, str] = json.loads((STATE / "ids.json").read_bytes())
    groups: dict[str, Path] = {}
    for name, cid in ids.items():
        candidates = [GROUP / cid, GROUP / f"docker-{cid}.scope"]
        groups[name] = next(path for path in candidates if (path / "memory.current").is_file())
    (STATE / "observing").touch()
    peaks: dict[int, dict[str, Any]] = {}
    count = 0
    last = time.monotonic()
    max_gap = 0.0
    max_skew = 0.0
    while True:
        stage = current_stage()
        if (STATE / "stop-observing").exists():
            break
        tick = time.monotonic()
        snapshot = sample(groups)
        max_skew = max(max_skew, time.monotonic() - tick)
        max_gap = max(max_gap, tick - last)
        last = tick
        count += 1
        stage_peaks = peaks.setdefault(stage, {"current": 0, "without_inactive_file": 0, "swap": 0})
        if snapshot["current"] > stage_peaks["current"]:
            stage_peaks["roles_at_sampled_peak"] = snapshot["roles"]
        for metric in ("current", "without_inactive_file", "swap"):
            stage_peaks[metric] = max(stage_peaks[metric], snapshot[metric])
        time.sleep(0.02)
    result = {
        **peak(GROUP),
        "per_role": {name: peak(path) for name, path in groups.items()},
        "sampled_stages": peaks,
        "samples": count,
        "max_gap_ms": round(max_gap * 1000, 2),
        "max_read_skew_ms": round(max_skew * 1000, 2),
    }
    temp = STATE / "memory.tmp"
    temp.write_text(json.dumps(result))
    temp.replace(STATE / "memory.json")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        if (GROUP / "memory.events").exists():
            (STATE / "partial.json").write_text(json.dumps(peak(GROUP)))
        (STATE / "failed").touch()
        raise
