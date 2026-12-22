"""The backup timer's units, read as data, and its script, run against a stand-in for Compose."""

import configparser
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
UNITS = ROOT / "deploy" / "systemd"


def unit(name: str) -> configparser.ConfigParser:
    parser = configparser.ConfigParser(interpolation=None, strict=True)
    parser.optionxform = str  # pyright: ignore[reportAttributeAccessIssue]
    parser.read_string((UNITS / name).read_text(encoding="utf-8"))
    return parser


def test_the_timer_runs_every_night_and_catches_up_after_a_reboot() -> None:
    timer = unit("globalens-backup.timer")
    assert timer["Timer"]["OnCalendar"] == "*-*-* 02:40:00 UTC"
    assert timer["Timer"]["Persistent"] == "true"
    assert timer["Timer"]["Unit"] == "globalens-backup.service"
    assert timer["Install"]["WantedBy"] == "timers.target"


def test_the_job_never_overlaps_a_deployment_and_ends_by_itself() -> None:
    service = unit("globalens-backup.service")["Service"]
    assert service["Type"] == "oneshot"
    assert service["TimeoutStartSec"] == "20min"  # over the container's own 600 seconds
    lock, script = service["ExecStart"].rsplit(" ", 1)
    assert lock == "/usr/bin/flock --shared /run/globalens.lock"
    path = ROOT / Path(script).relative_to("/opt/globalens")
    assert path.stat().st_mode & 0o111 == 0o111


def test_the_script_runs_one_backup_and_passes_its_failure_on(tmp_path: Path) -> None:
    (tmp_path / "systemd").mkdir()
    script = shutil.copy(UNITS / "run-backup.sh", tmp_path / "systemd")
    compose = tmp_path / "node-compose"
    compose.write_text('#!/bin/sh\necho "$*"\nexit 3\n')
    compose.chmod(0o755)
    done = subprocess.run([script], capture_output=True, text=True, timeout=10, check=False)
    assert done.returncode == 3
    assert done.stdout == "run --rm --no-deps --pull never -T backup\n"
