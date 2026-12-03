"""Emit ledger lines from the signed late-write and Chromium regressions (bench/README.md)."""

import argparse
import hashlib
import json
import subprocess
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

SCRIPT = "bench/late_write_receipts.py"


def summary(path: Path, marker: str) -> list[dict[str, Any]]:
    return [
        json.loads(line.split(marker, 1)[1])
        for line in path.read_text().splitlines()
        if marker in line and line.lstrip(".").startswith(marker)
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay_log", type=Path)
    parser.add_argument("exports", type=Path)
    parser.add_argument("day_browser", type=Path)
    parser.add_argument("outage_browser", type=Path)
    args = parser.parse_args()
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if subprocess.check_output(["git", "status", "--porcelain"]):
        commit += "+dirty"

    def emit(metric: str, value: int, unit: str, dataset: str, detail: dict[str, Any]) -> None:
        print(
            json.dumps(
                {
                    "metric": metric,
                    "value": value,
                    "unit": unit,
                    "ci": None,
                    "commit": commit,
                    "dataset_version": dataset,
                    "script": SCRIPT,
                    "ts": datetime.now(UTC).isoformat(),
                    "label": "measured",
                    "source": "production",
                    "detail": detail,
                },
                sort_keys=True,
            )
        )

    trials = summary(args.replay_log, "LATE_WRITE_REPLAY ")
    assert len(trials) == 28
    inputs = {row["source_sha256"] for row in trials}
    assert len(inputs) == 7
    digest = hashlib.sha256("".join(sorted(inputs)).encode()).hexdigest()
    dataset = f"gkg-week:20261109-15:seven-daily-peaks:{digest}"
    split: dict[str, Any] = {}
    for mode in ("paired", "split", "post-seal", "lost-response"):
        rows = [row for row in trials if row["mode"] == mode]
        assert len({row["stamp"] for row in rows}) == 7
        counts: Counter[str] = Counter()
        for row in rows:
            counts.update(row["put_status"])
        split[mode] = {
            "target_min": min(row["target_total"] for row in rows),
            "target_max": max(row["target_total"] for row in rows),
            "origin_puts_by_status": dict(counts),
        }
    transport = "Production worker/SDK; disposable PostgreSQL and signed loopback S3 responses."
    context = {
        "producer": "apps/worker/tests/pg/replay_late_writes.py",
        "transport": transport,
        "cases": split,
        "source_sha256": sorted(inputs),
    }
    emit(
        "late_publish_peak_stamp_puts_max",
        max(r["max_interval"] for r in trials),
        "writes",
        dataset,
        context,
    )
    emit(
        "late_publish_peak_compaction_puts_max",
        max(r["max_compaction"] for r in trials),
        "writes",
        dataset,
        context,
    )

    days = summary(args.replay_log, "LATE_DAY_REPLAY ")
    assert len(days) == 2
    for mode, report in [("post-seal", args.day_browser), ("outage", args.outage_browser)]:
        (row,) = [r for r in days if r["mode"] == mode]
        browser = json.loads(report.read_bytes())
        snapshots = sorted(
            (args.exports / mode / "snapshots").glob("*.json"), key=lambda p: int(p.stem)
        )
        assert row["passes"] == browser["passes"] == browser["newestVisible"] == len(snapshots)
        digest = hashlib.sha256(b"".join(p.read_bytes() for p in snapshots)).hexdigest()
        assert browser["pointersSha256"] == digest
        dataset = f"gkg-week:20261110:{mode}:pointers-sha256:{digest}"
        detail = {
            "browser": browser,
            "reader_commit": browser["readerCommit"],
            "reader": "bench/point-window-replay.mjs",
            "transport": "Chromium, loopback HTTP",
            "fixture_sha256": row["source_sha256"],
            "origin_puts_by_status": row["put_status"],
            "mixed_interval_writes": row["mixed_interval_writes"],
            "published": row["published"],
            "max_metadata": row["max_metadata"],
        }
        emit(
            "late_publish_mobile_increment_bytes_max",
            browser["worst"]["bytes"],
            "bytes",
            dataset,
            detail,
        )
        emit("late_publish_mobile_cold_bytes_max", browser["maxCold"], "bytes", dataset, detail)


if __name__ == "__main__":
    main()
