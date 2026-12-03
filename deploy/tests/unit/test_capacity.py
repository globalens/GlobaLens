import hashlib
import importlib.util
import json
from pathlib import Path
from types import ModuleType

import pytest


def module(name: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        name, Path(__file__).resolve().parents[3] / "bench" / "capacity" / f"{name}.py"
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_same_complete_two_hours_and_content_digest(tmp_path: Path) -> None:
    run = module("run")
    for hour in (11, 12):
        for minute in (0, 15, 30, 45):
            for translation in ("", ".translation"):
                name = f"20260102{hour}{minute:02d}00{translation}.gkg.csv.zip"
                (tmp_path / name).write_bytes(name.encode())
    largest = tmp_path / "20260102121500.translation.gkg.csv.zip"
    largest.write_bytes(b"A" * 1000)
    first = run.fixture_hours(tmp_path)
    assert first["hour"] == "2026-01-02T12:00:00+00:00"
    assert len(first["files"]) == 16
    assert first == run.fixture_hours(tmp_path)
    largest.write_bytes(b"B" * 1000)
    assert first["sha256"] != run.fixture_hours(tmp_path)["sha256"]
    largest.unlink()
    with pytest.raises(ValueError, match="incomplete"):
        run.fixture_hours(tmp_path)


def test_referenced_bytes_and_hash_are_checked(tmp_path: Path) -> None:
    replay = module("verify")
    data = b"synthetic bytes"
    key = f"live/dt=2026-01-02/hour/{hashlib.sha256(data).hexdigest()[:32]}.arrow"
    path = tmp_path / key
    path.parent.mkdir(parents=True)
    path.write_bytes(data)
    assert replay.checked(tmp_path, key, len(data)) == data
    with pytest.raises(ValueError, match="length"):
        replay.checked(tmp_path, key, 1)
    path.write_bytes(b"different bytes")
    with pytest.raises(ValueError, match="hash"):
        replay.checked(tmp_path, key, len(path.read_bytes()))
    with pytest.raises(ValueError, match="key"):
        replay.checked(tmp_path, "../outside", 1)


def test_aggregate_sample_and_per_role_high_water_are_distinct(tmp_path: Path) -> None:
    observe = module("observe")
    cgroups: dict[str, Path] = {}
    for key, current, peak in [("poll", 20, 30), ("work", 55, 80), ("publish", 25, 70)]:
        path = tmp_path / key
        path.mkdir()
        (path / "memory.current").write_text(str(current))
        (path / "memory.peak").write_text(str(peak))
        (path / "memory.swap.current").write_text("0")
        (path / "memory.stat").write_text("anon 10\nfile 7\ninactive_file 4\n")
        cgroups[key] = path
    state = observe.sample(cgroups)
    assert state["current"] == 100
    assert state["without_inactive_file"] == 88
    assert {k: v["current"] for k, v in state["roles"].items()} == {
        "poll": 20,
        "work": 55,
        "publish": 25,
    }
    json.dumps(state)
