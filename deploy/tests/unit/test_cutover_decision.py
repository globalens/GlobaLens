"""The archive receipt alone cannot authorize a planned, destructive reinstall."""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from typing import Any

import pytest

from deploy.rebuild.cutover import CutoverEvidence
from deploy.rebuild.journal import Journal
from deploy.rebuild.receipts import ExportsReceipts, ReceiptError
from deploy.tests.unit.test_rebuild_receipts import CASE, NOW, PIN, Authority, Bucket, run


def test_archival_checkpoint_cannot_authorize_shared_submission(tmp_path: Path) -> None:
    journal = Journal(ExportsReceipts(Bucket(tmp_path)), CASE, checkpoint=PIN)
    with pytest.raises(ReceiptError, match="cutover"):
        journal.reserve(NOW)
    assert list(tmp_path.iterdir()) == []


def test_before_checkpoint_abort_excludes_later_submission(tmp_path: Path) -> None:
    reader = CutoverEvidence(Authority(abort=True), release=PIN.release, source_generation="d" * 64)
    early = Journal(ExportsReceipts(Bucket(tmp_path)), CASE, cutover=reader)
    assert early.confirm_abort()
    assert early.confirm_abort()
    assert not run(Bucket(tmp_path)).reserve(NOW)
    with pytest.raises(ValueError, match="intent"):
        run(Bucket(tmp_path)).resume(NOW)


def test_legacy_intent_remains_recoverable_and_excludes_abort(tmp_path: Path) -> None:
    old = Journal(ExportsReceipts(Bucket(tmp_path)), CASE, checkpoint=PIN)
    fields = {
        "operation": CASE.operation,
        "service": CASE.service,
        "request_sha256": CASE.request_sha256,
        "poll_until": CASE.poll_until.isoformat(),
        "release": PIN.release,
        "checkpoint": PIN.key,
    }
    (tmp_path / (old.prefix + ".intent.json")).write_text(json.dumps(fields))
    assert old.resume(NOW) == "reconcile"
    assert not run(Bucket(tmp_path), abort=True).confirm_abort()
    assert not run(Bucket(tmp_path)).reserve(NOW)


@pytest.mark.parametrize("abort_wins", [True, False])
def test_owner_abort_racing_an_approved_submission(tmp_path: Path, abort_wins: bool) -> None:
    checked = Event()
    proceed = Event()

    class Paused(Bucket):
        def put_object(self, **kw: Any) -> dict[str, Any]:
            checked.set()
            assert proceed.wait(5)
            return super().put_object(**kw)

    protected = Authority()
    evidence = CutoverEvidence(protected, release=PIN.release, source_generation="d" * 64)
    submitter = Journal(ExportsReceipts(Paused(tmp_path)), CASE, checkpoint=PIN, cutover=evidence)
    recovery = Journal(ExportsReceipts(Bucket(tmp_path)), CASE, cutover=evidence)
    with ThreadPoolExecutor(1) as pool:
        permit = pool.submit(submitter.reserve, NOW)
        try:
            assert checked.wait(5)
            protected.abort = True
            if abort_wins:
                assert recovery.confirm_abort()
        finally:
            proceed.set()
        assert permit.result(timeout=5) != abort_wins
    assert recovery.confirm_abort() == abort_wins


@pytest.mark.parametrize(
    "doc,field",
    [
        ("hold", "operation"),
        ("hold", "release"),
        ("hold", "service"),
        ("hold", "source_generation"),
        ("hold", "request_sha256"),
        ("hold", "poll_until"),
        ("hold", "prior_access_sha256"),
        ("ready", "checkpoint"),
        ("ready", "hold_sha256"),
        ("ready", "database_cut_sha256"),
        ("ready", "origin_fence_sha256"),
    ],
)
def test_wrong_protected_binding_cannot_create_intent(tmp_path: Path, doc: str, field: str) -> None:
    authority = Authority()
    changed = json.loads(getattr(authority, doc))
    changed[field] = "mismatch"
    setattr(authority, doc, json.dumps(changed).encode())
    reader = CutoverEvidence(authority, release=PIN.release, source_generation="d" * 64)
    journal = Journal(ExportsReceipts(Bucket(tmp_path)), CASE, checkpoint=PIN, cutover=reader)
    with pytest.raises(ReceiptError, match="cutover"):
        journal.reserve(NOW)
    assert list(tmp_path.iterdir()) == []


def test_missing_or_conflicting_owner_abort_does_not_submit_or_thaw(tmp_path: Path) -> None:
    with pytest.raises(ReceiptError, match="missing"):
        run(Bucket(tmp_path)).confirm_abort()
    with pytest.raises(ReceiptError, match="abort pending"):
        run(Bucket(tmp_path), abort=True).reserve(NOW)
    assert list(tmp_path.iterdir()) == []


def test_lost_abort_acknowledgement_can_only_recover_its_own_decision(tmp_path: Path) -> None:
    bucket = Bucket(tmp_path)
    bucket.lose = "intent"
    with pytest.raises(ReceiptError, match="unconfirmed"):
        run(bucket, abort=True).confirm_abort()
    assert not run(Bucket(tmp_path)).reserve(NOW)
    assert run(Bucket(tmp_path), abort=True).confirm_abort()


@pytest.mark.parametrize("elapsed,claimed", [([0, 1900], False), ([0, 1, 1900], True)])
def test_slow_evidence_or_readback_cannot_give_expired_permit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, elapsed: list[int], claimed: bool
) -> None:
    ticks = iter(elapsed)
    monkeypatch.setattr("deploy.rebuild.journal.monotonic", lambda: next(ticks))
    assert not run(Bucket(tmp_path)).reserve(NOW)
    assert bool(list(tmp_path.iterdir())) == claimed
    if claimed:
        assert run(Bucket(tmp_path)).resume(NOW) == "reconcile"


def test_ambiguous_protected_record_is_rejected(tmp_path: Path) -> None:
    authority = Authority()
    authority.hold = authority.hold.replace(b'"v": 1', b'"v": 1, "v": 1')
    reader = CutoverEvidence(authority, release=PIN.release, source_generation="d" * 64)
    with pytest.raises(ReceiptError, match="invalid"):
        Journal(ExportsReceipts(Bucket(tmp_path)), CASE, checkpoint=PIN, cutover=reader).reserve(
            NOW
        )
    assert list(tmp_path.iterdir()) == []


def test_service_hold_only_authorizes_the_named_dispatch(tmp_path: Path) -> None:
    from dataclasses import replace

    other = replace(CASE, operation="00000000-0000-4000-8000-000000000003")
    reader = CutoverEvidence(Authority(), release=PIN.release, source_generation="d" * 64)
    runner = Journal(ExportsReceipts(Bucket(tmp_path)), other, checkpoint=PIN, cutover=reader)
    with pytest.raises(ReceiptError, match="differs"):
        runner.reserve(NOW)
    with pytest.raises(ReceiptError, match="differs"):
        runner.confirm_abort()
    assert list(tmp_path.iterdir()) == []
