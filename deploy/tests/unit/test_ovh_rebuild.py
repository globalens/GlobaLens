"""The OVH US request, journal and task decisions, without a provider or an account."""

import base64
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock

import pytest

from deploy.rebuild import contract as rc
from deploy.rebuild.journal import Intent, Journal, SubmissionReceipt

ROOT = Path(__file__).resolve().parents[3]
NOW = datetime(2030, 1, 1, tzinfo=UTC)
RELEASE = "a" * 40
OP = "00000000-0000-4000-8000-000000000001"
SERVICE = "vps.example.invalid"
TOKEN = b"glboot1." + base64.urlsafe_b64encode(
    json.dumps(
        {"url": "https://bundle.invalid/temporary", "sha256": "0" * 64, "key": "1" * 64}
    ).encode()
).rstrip(b"=")


def inputs() -> tuple[rc.SourcePins, bytes, bytes, bytes]:
    template = (ROOT / "deploy/rebuild/post-install.sh.in").read_bytes()
    program = (ROOT / "deploy/firstboot/firstboot.py").read_bytes()
    firewall = (ROOT / "deploy/firstboot/firewall.nft").read_bytes()
    pins = rc.SourcePins(
        RELEASE, *(hashlib.sha256(x).hexdigest() for x in (template, program, firewall))
    )
    return pins, template, program, firewall


def request() -> rc.RebuildRequest:
    return rc.render_request(
        "image-test", ["image-test"], *inputs(), TOKEN, hashlib.sha256(TOKEN).hexdigest()
    )


def intent() -> Intent:
    return Intent(OP, SERVICE, request().sha256, NOW + timedelta(minutes=15))


def task(state: str, task_id: int = 7) -> dict[str, object]:
    return {
        "type": "reinstallVm",
        "id": task_id,
        "state": state,
        "progress": 100,
        "date": "2030-01-01T00:00:00Z",
    }


def test_body_matches_us_vps_rebuild_and_debug_output_is_safe() -> None:
    req = request()
    assert set(req.body()) == {"imageId", "postInstallScript"}
    assert req.body()["imageId"] == "image-test"
    assert req.body()["postInstallScript"].startswith("#!/bin/bash\n")
    assert req.sha256 == request().sha256
    assert "glboot1." not in repr(req) and "#!/bin/bash" not in repr(req)
    assert req.body()["postInstallScript"] not in repr(req)


@pytest.mark.parametrize("index", [1, 2, 3, 4])
def test_unapproved_template_source_or_token_is_rejected(index: int) -> None:
    pins, template, program, firewall = inputs()
    parts = [template, program, firewall, TOKEN]
    parts[index - 1] += b"corruption"
    with pytest.raises(ValueError, match="digest"):
        rc.render_request(
            "image-test",
            ["image-test"],
            pins,
            parts[0],
            parts[1],
            parts[2],
            parts[3],
            hashlib.sha256(TOKEN).hexdigest(),
        )


def test_foreign_image_and_malformed_token_rejected() -> None:
    with pytest.raises(ValueError, match="image"):
        rc.render_request(
            "image", "image-test", *inputs(), TOKEN, hashlib.sha256(TOKEN).hexdigest()
        )
    with pytest.raises(ValueError, match="image"):
        rc.render_request(
            "elsewhere", ["image-test"], *inputs(), TOKEN, hashlib.sha256(TOKEN).hexdigest()
        )
    bad = b"glboot1.not-valid"
    with pytest.raises(ValueError, match="token"):
        rc.render_request(
            "image-test", ["image-test"], *inputs(), bad, hashlib.sha256(bad).hexdigest()
        )


def test_lost_post_response_and_duplicate_runners_cannot_retry(tmp_path: Path) -> None:
    case = intent()
    fake_post = Mock(side_effect=TimeoutError)

    def start(_runner: int) -> None:
        journal = Journal(tmp_path, case)
        if journal.reserve(NOW):
            with pytest.raises(TimeoutError):
                fake_post(case.service, request().body())

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(start, range(8)))
    start(9)
    assert fake_post.call_count == 1
    # Only the winner issues the fake POST. Its response is lost. A fresh process sees the intent.
    assert Journal(tmp_path, case).resume(NOW) == "reconcile"
    assert not Journal(tmp_path, case).reserve(NOW)
    other = replace(case, operation="00000000-0000-4000-8000-000000000002")
    assert not Journal(tmp_path, other).reserve(NOW)
    with pytest.raises(ValueError, match="intent"):
        Journal(tmp_path, other).resume(NOW)
    with pytest.raises(ValueError, match="receipt"):
        Journal(tmp_path, case).observe(SERVICE, task("done"), NOW)
    assert all(b"glboot1." not in f.read_bytes() for f in tmp_path.iterdir())


def test_correlated_receipt_recovery_and_provider_completion(tmp_path: Path) -> None:
    case = intent()
    assert Journal(tmp_path, case).reserve(NOW)
    receipt = SubmissionReceipt(case.service, case.operation, case.request_sha256, 7)
    for wrong in (
        replace(receipt, service="other"),
        replace(receipt, operation="wrong"),
        replace(receipt, request_sha256="b" * 64),
    ):
        with pytest.raises(ValueError, match="receipt"):
            Journal(tmp_path, case).recover(wrong)
    Journal(tmp_path, case).recover(receipt)
    Journal(tmp_path, case).recover(receipt)
    assert Journal(tmp_path, case).resume(NOW) == "poll"
    assert Journal(tmp_path, case).resume(case.poll_until) == "operator"
    with pytest.raises(ValueError, match="receipt"):
        Journal(tmp_path, case).recover(replace(receipt, task_id=9))
    with pytest.raises(ValueError, match="task"):
        Journal(tmp_path, case).observe(SERVICE, task("done", 8), NOW)
    with pytest.raises(ValueError, match="different service"):
        Journal(tmp_path, case).observe("other", task("done"), NOW)
    assert Journal(tmp_path, case).observe(SERVICE, task("done"), NOW) == "verify_guest"
    # A failed or missing restore keeps guest verification outstanding across restarts.
    assert Journal(tmp_path, case).resume(case.poll_until) == "verify_guest"
    assert Journal(tmp_path, case).observe(SERVICE, task("doing"), NOW) == "verify_guest"
    with pytest.raises(ValueError, match="terminal"):
        Journal(tmp_path, case).observe(SERVICE, task("error"), NOW)


@pytest.mark.parametrize(
    ("state", "answer"),
    [
        ("todo", "poll"),
        ("doing", "poll"),
        ("waitingAck", "operator"),
        ("paused", "operator"),
        ("blocked", "operator"),
        ("error", "failed"),
        ("cancelled", "failed"),
        ("done", "verify_guest"),
    ],
)
def test_every_provider_state(tmp_path: Path, state: str, answer: str) -> None:
    case = intent()
    assert Journal(tmp_path, case).reserve(NOW)
    assert Journal(tmp_path, case).record_post_response(SERVICE, task(state), NOW) == answer
    if answer == "failed":
        assert Journal(tmp_path, case).observe(SERVICE, task("doing"), NOW) == "failed"
        assert Journal(tmp_path, case).resume(NOW) == "failed"
    assert not Journal(tmp_path, case).reserve(NOW)


@pytest.mark.parametrize(
    "fields", [{"type": "upgradeVm"}, {"state": "unknown"}, {"id": True}, {"id": 0}, {"id": "7"}]
)
def test_invalid_response_keeps_ambiguous_intent(tmp_path: Path, fields: dict[str, object]) -> None:
    case = intent()
    assert Journal(tmp_path, case).reserve(NOW)
    with pytest.raises(ValueError, match="task"):
        Journal(tmp_path, case).record_post_response(SERVICE, task("todo") | fields, NOW)
    assert Journal(tmp_path, case).resume(NOW) == "reconcile"


def test_late_runner_cannot_start_a_drill(tmp_path: Path) -> None:
    case = intent()
    assert not Journal(tmp_path, case).reserve(case.poll_until)
    assert list(tmp_path.iterdir()) == []
