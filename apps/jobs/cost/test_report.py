import json
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

from .report import build_report

ROOT = Path(__file__).resolve().parents[3]
FIXTURE = ROOT / "tests/fixtures/cost/evidence.json"
LEDGER = ROOT / "tests/fixtures/cost/one-offs.json"
TODAY = date(2026, 11, 30)


def test_recorded_charges_and_quotas_only() -> None:
    report = build_report(json.loads(FIXTURE.read_text()), json.loads(LEDGER.read_text()), TODAY)
    assert report["charges_cents"] == {"node": 535, "domain": 0, "r2": None}
    assert report["usage"]["class_a"] == 800000
    assert report["one_off_cents"] == {"drill": 76}
    assert report["through"] == "2026-11-29"
    assert "private" not in json.dumps(report)


def test_month_boundary_never_carries_a_fixed_charge_or_usage() -> None:
    report = build_report(json.loads(FIXTURE.read_text()), [], date(2026, 12, 1))
    assert report["through"] is None
    assert set(report["charges_cents"].values()) == {None}
    assert set(report["usage"].values()) == {None}
    assert report["month"] == "2026-12"


@pytest.mark.parametrize("bad", [True, -1, 0.1, "1", 2**53])
def test_invalid_usage_rejected(bad: object) -> None:
    data = json.loads(FIXTURE.read_text())
    data["usage"]["class_a"] = bad
    with pytest.raises(ValueError):
        build_report(data, [], TODAY)


def test_unavailable_inputs_and_invalid_future_cutoff() -> None:
    report = build_report({}, [], TODAY)
    assert report["through"] is None
    assert report["one_off_cents"] == {}
    with pytest.raises(ValueError):
        build_report({"through": "2026-12-01"}, [], TODAY)


def test_cli_emits_public_document_and_keeps_last_good_on_failure(tmp_path: Path) -> None:
    output = tmp_path / "cdn/cost.json"
    command = [
        sys.executable,
        "-m",
        "apps.jobs.cost.report",
        "--evidence",
        str(FIXTURE),
        "--ledger",
        str(LEDGER),
        "--day",
        TODAY.isoformat(),
        "--output",
        str(output),
    ]
    subprocess.run(command, cwd=ROOT, check=True)
    original = output.read_bytes()
    assert json.loads(original)["one_off_cents"] == {"drill": 76}
    malformed = tmp_path / "bad.json"
    malformed.write_text('{"through": "PRIVATE INPUT"}')
    command[command.index(str(FIXTURE))] = str(malformed)
    failed = subprocess.run(command, cwd=ROOT, capture_output=True)
    assert failed.returncode != 0
    assert b"PRIVATE INPUT" not in failed.stderr
    assert output.read_bytes() == original


def test_refund_offsets_only_its_own_ledger() -> None:
    evidence = json.loads(FIXTURE.read_text())
    evidence["charges_cents"]["node"] = -125
    ledger = json.loads(LEDGER.read_text())
    ledger.append({"day": "2026-11-21", "category": "drill", "usd_cents": -30})
    report = build_report(evidence, ledger, TODAY)
    assert report["charges_cents"]["node"] == -125
    assert report["one_off_cents"] == {"drill": 46}
