"""A mixed publication spends part of its writes on the interval and part on the cut."""

import runpy
from pathlib import Path
from typing import Any

BENCHMARK = Path(__file__).resolve().parents[4] / "bench" / "data_plane.py"


def test_split_stamp_with_a_simultaneous_cut_and_its_restart(tmp_path: Path) -> None:
    def event(stamps: list[str], kinds: dict[str, int]) -> dict[str, Any]:
        return {
            "intervals": len(stamps),
            "stamps": stamps,
            "cut_hour": "2026-11-10T10:00:00+00:00",
            "puts": {k: {"n": n} for k, n in kinds.items()},
            "writes": sum(kinds.values()),
            "heads": 0,
            "skipped": 0,
        }

    raw = tmp_path / "writes.jsonl"
    raw.write_text('{"key":"raw/fixture/a"}\n{"key":"lake/fixture/b"}\n')
    writes = runpy.run_path(str(BENCHMARK))["writes"]
    result = writes(
        [
            event(["stamp"], {"points": 1, "now": 1}),
            event(["stamp"], {"late-titles": 2, "late-manifest": 1, "now": 2, "hour-index": 1}),
            event([], {"manifest": 1, "now": 1}),
        ],
        raw,
    )
    assert result["stamps_split"] == 1
    assert result["per_interval"] == 9  # 7 interval PUT attempts and 2 tier-1 writes
    assert result["max_compaction_hour"] == 3
    assert result["per_hourly_pass"] == 1.5
