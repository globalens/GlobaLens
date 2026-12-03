"""Separate runner processes compete for the same private, create-only object records."""

import hashlib
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import pytest

from deploy.rebuild.cutover import CutoverEvidence
from deploy.rebuild.journal import Checkpoint, Intent, Journal, SubmissionReceipt
from deploy.rebuild.receipts import DirectoryReceipts, ExportsReceipts, ReceiptError

NOW = datetime(2030, 1, 1, tzinfo=UTC)
CASE = Intent(
    "00000000-0000-4000-8000-000000000001",
    "private-vps.invalid",
    "a" * 64,
    NOW + timedelta(minutes=30),
)
PIN = Checkpoint(release="b" * 40, key="p1/checkpoints/" + "c" * 64 + ".json")
OTHER = replace(CASE, operation="00000000-0000-4000-8000-000000000002")
SECRET = "private-sentinel-token"  # synthetic; errors and stored task payloads must exclude it
TASK: dict[str, object] = {"id": 731, "type": "reinstallVm", "state": "todo", "description": SECRET}


class Rejected(Exception):
    def __init__(self, status: int, code: str) -> None:
        super().__init__(SECRET)
        self.response = {"ResponseMetadata": {"HTTPStatusCode": status}, "Error": {"Code": code}}


class Bucket:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.lose: str | None = None

    def put_object(self, **kw: Any) -> dict[str, Any]:
        assert kw["Bucket"] == "globalens-exports" and kw["IfNoneMatch"] == "*"
        assert kw["ContentType"] == "application/json" and kw["CacheControl"] == "private, no-store"
        assert kw["Key"].startswith("p1/rebuild/")
        dest = self.root / kw["Key"].split("/")[-1]
        if not DirectoryReceipts(self.root).create(dest.name, kw["Body"]):
            raise Rejected(412, "PreconditionFailed")
        if self.lose is not None and dest.name.endswith(self.lose + ".json"):
            raise TimeoutError(SECRET)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def get_object(self, **kw: Any) -> dict[str, Any]:
        assert kw["Bucket"] == "globalens-exports" and kw["Key"].startswith("p1/rebuild/")
        try:
            data = (self.root / kw["Key"].split("/")[-1]).read_bytes()
        except FileNotFoundError as err:
            raise Rejected(404, "NoSuchKey") from err
        return {
            "ResponseMetadata": {"HTTPStatusCode": 200},
            "ContentLength": len(data),
            "Body": BytesIO(data),
        }


class Authority:
    """A separate protected origin. The journal's S3 client cannot write these test records."""

    def __init__(self, case: Intent = CASE, pin: Checkpoint = PIN, *, abort: bool = False) -> None:
        source = hashlib.sha256(case.service.encode()).hexdigest()
        self.service_prefix = f"p1/rebuild-authority/{source}/"
        self.prefix = self.service_prefix + case.operation + "/"
        hold = {
            "v": 1,
            "operation": case.operation,
            "service": case.service,
            "request_sha256": case.request_sha256,
            "poll_until": case.poll_until.isoformat(),
            "release": pin.release,
            "source_generation": "d" * 64,
            "prior_access_sha256": "e" * 64,
        }
        self.abort = abort
        self.hold = json.dumps(hold).encode()
        self.ready = json.dumps(
            {
                "v": 1,
                "hold_sha256": hashlib.sha256(self.hold).hexdigest(),
                "checkpoint": pin.key,
                "database_cut_sha256": "1" * 64,
                "origin_fence_sha256": "2" * 64,
            }
        ).encode()

    def get_object(self, **kw: str) -> dict[str, Any]:
        assert kw["Bucket"] == "globalens-exports"
        docs = {
            self.service_prefix + "hold.json": self.hold,
            self.prefix + "ready.json": self.ready,
        }
        if self.abort:
            docs[self.prefix + "abort.json"] = json.dumps(
                {
                    "v": 1,
                    "decision": "abort",
                    "hold_sha256": hashlib.sha256(self.hold).hexdigest(),
                }
            ).encode()
        if kw["Key"] not in docs:
            raise Rejected(404, "NoSuchKey")
        raw = docs[kw["Key"]]
        return {
            "ResponseMetadata": {"HTTPStatusCode": 200},
            "ContentLength": len(raw),
            "Body": BytesIO(raw),
        }


def run(bucket: Any, case: Intent = CASE, pin: Checkpoint = PIN, *, abort: bool = False) -> Journal:
    reader = CutoverEvidence(
        Authority(case, pin, abort=abort), release=pin.release, source_generation="d" * 64
    )
    return Journal(ExportsReceipts(bucket), case, checkpoint=pin, cutover=reader)


@pytest.mark.parametrize("different_operations", [False, True])
def test_separate_runners_and_dispatches_get_one_permit(
    tmp_path: Path, different_operations: bool
) -> None:
    origin = tmp_path / "shared-exports"
    origin.mkdir()
    second_case = OTHER if different_operations else CASE

    def invoke(item: tuple[str, str]) -> bool:
        home, operation = item
        directory = tmp_path / home
        directory.mkdir()
        # Each process has its own working directory and client. Only the fake bucket persists.
        child = subprocess.run(
            [
                sys.executable,
                "-c",
                """
import sys
from dataclasses import replace
from pathlib import Path
from deploy.tests.unit.test_rebuild_receipts import Bucket, CASE, NOW, run
print(int(run(Bucket(Path(sys.argv[1])), replace(CASE, operation=sys.argv[2])).reserve(NOW)))
""",
                str(origin),
                operation,
            ],
            cwd=directory,
            check=True,
            capture_output=True,
            text=True,
            env={
                "PYTHONPATH": str(Path(__file__).resolve().parents[3]),
                "PYTHONDONTWRITEBYTECODE": "1",
            },
        )
        return child.stdout.strip() == "1"

    with ThreadPoolExecutor(2) as pool:
        wins = list(
            pool.map(invoke, [("first", CASE.operation), ("second", second_case.operation)])
        )
    first = Bucket(origin)
    assert sum(wins) == 1
    winner, loser = (CASE, second_case) if wins[0] else (second_case, CASE)
    assert run(Bucket(origin), winner).resume(NOW) == "reconcile"
    assert not run(Bucket(origin), winner).reserve(NOW)
    assert not run(Bucket(origin), loser).reserve(NOW)
    if different_operations:
        with pytest.raises(ValueError, match="intent"):
            run(Bucket(origin), loser).resume(NOW)
    for different in (
        replace(PIN, release="d" * 40),
        replace(PIN, key="p1/checkpoints/" + "d" * 64 + ".json"),
    ):
        with pytest.raises(ValueError, match="intent"):
            run(first, winner, different).resume(NOW)


def test_cancelled_runner_and_lost_responses_never_grant_another_permit(tmp_path: Path) -> None:
    bucket = Bucket(tmp_path)
    bucket.lose = "intent"
    with pytest.raises(ReceiptError) as raised:
        run(bucket).reserve(NOW)
    assert SECRET not in str(raised.value) and SECRET not in repr(raised.value)
    replacement = run(Bucket(tmp_path))
    assert not replacement.reserve(NOW)
    assert replacement.resume(NOW) == "reconcile"
    with pytest.raises(ValueError, match="receipt"):
        replacement.observe(CASE.service, TASK, NOW)
    receipt = SubmissionReceipt(CASE.service, CASE.operation, CASE.request_sha256, 731)
    bucket.lose = "receipt"
    with pytest.raises(ReceiptError):
        run(bucket).recover(receipt)
    assert replacement.resume(NOW) == "poll"
    replacement.recover(receipt)
    with pytest.raises(ValueError, match="conflicting"):
        replacement.recover(replace(receipt, task_id=732))
    assert replacement.resume(CASE.poll_until) == "operator"
    bucket.lose = "terminal"
    with pytest.raises(ReceiptError):
        run(bucket).observe(CASE.service, TASK | {"state": "done"}, NOW)
    assert replacement.resume(NOW) == "verify_guest"
    assert replacement.observe(CASE.service, TASK, NOW) == "verify_guest"
    with pytest.raises(ValueError, match="conflicting"):
        replacement.observe(CASE.service, TASK | {"state": "error"}, NOW)
    assert not replacement.reserve(NOW)
    assert all(SECRET.encode() not in path.read_bytes() for path in tmp_path.iterdir())
    assert (
        CASE.service not in repr(CASE)
        and CASE.service not in repr(receipt)
        and PIN.key not in repr(PIN)
    )


def test_only_a_confirmed_create_can_win_and_only_no_such_key_means_absent() -> None:
    client = Mock()
    journal = run(client)
    for reply in ({}, {"ResponseMetadata": {"HTTPStatusCode": 500}}):
        client.put_object.return_value = reply
        with pytest.raises(ReceiptError):
            journal.reserve(NOW)
    client.put_object.side_effect = Rejected(412, "PreconditionFailed")
    assert not journal.reserve(NOW)
    for error in (
        Rejected(403, "AccessDenied"),
        Rejected(404, "NoSuchBucket"),
        TimeoutError(SECRET),
    ):
        client.get_object.side_effect = error
        with pytest.raises(ReceiptError) as raised:
            journal.resume(NOW)
        assert SECRET not in str(raised.value)
    with pytest.raises(ValueError):
        Journal(ExportsReceipts(client), CASE)


def test_retrieval_is_bounded_and_rejects_corrupt_records(tmp_path: Path) -> None:
    client = Mock()
    for status, length, content in (
        (200, 20_000, b"x"),
        (200, 4, b"{}"),
        (200, 2, b"\xff\xff"),
        (206, 2, b"{}"),
    ):
        body = BytesIO(content)
        client.get_object.return_value = {
            "ResponseMetadata": {"HTTPStatusCode": status},
            "ContentLength": length,
            "Body": body,
        }
        with pytest.raises((ReceiptError, ValueError)) as raised:
            run(client).resume(NOW)
        assert body.closed
        assert SECRET not in str(raised.value)
    assert run(Bucket(tmp_path)).reserve(NOW)
    claim = tmp_path / (hashlib.sha256(CASE.service.encode()).hexdigest() + ".intent.json")
    stored = json.loads(claim.read_bytes())
    assert stored["release"] == PIN.release and stored["checkpoint"] == PIN.key


def test_lost_provider_response_only_an_independently_correlated_receipt_can_resume(
    tmp_path: Path,
) -> None:
    provider_posts = 0
    for _ in range(2):
        journal = run(Bucket(tmp_path))
        if journal.reserve(NOW):
            provider_posts += 1  # accepted; original runner dies before receiving the task ID
    journal = run(Bucket(tmp_path))
    assert provider_posts == 1 and journal.resume(NOW) == "reconcile"
    with pytest.raises(ValueError, match="receipt"):
        journal.observe(CASE.service, TASK, NOW)  # a listing has no submission identity
    journal.recover(SubmissionReceipt(CASE.service, CASE.operation, CASE.request_sha256, 731))
    assert (
        run(Bucket(tmp_path)).observe(CASE.service, TASK | {"state": "cancelled"}, NOW) == "failed"
    )
    assert run(Bucket(tmp_path)).resume(NOW) == "failed"


def test_confirmed_creation_without_matching_readback_grants_no_permit() -> None:
    client = Mock()
    client.put_object.return_value = {"ResponseMetadata": {"HTTPStatusCode": 200}}
    client.get_object.return_value = {
        "ResponseMetadata": {"HTTPStatusCode": 200},
        "ContentLength": 2,
        "Body": BytesIO(b"{}"),
    }
    with pytest.raises(ValueError, match="intent"):
        run(client).reserve(NOW)


def test_no_provider_acceptance_on_an_unconfirmed_store_result(tmp_path: Path) -> None:
    client = Mock()
    client.put_object.side_effect = TimeoutError(SECRET)
    with pytest.raises(ReceiptError) as failed:
        run(client).reserve(NOW)
    assert SECRET not in str(failed.value)
    # No claim reached this origin. The next process must still win a confirmed creation.
    renewed = run(Bucket(tmp_path))
    assert renewed.reserve(NOW)
    assert not run(Bucket(tmp_path)).reserve(NOW)


@pytest.mark.parametrize("field", ["release", "key"])
def test_bad_checkpoint_pins_are_rejected_without_echoing_private_values(field: str) -> None:
    with pytest.raises(ValueError) as invalid:
        if field == "release":
            replace(PIN, release=SECRET)
        else:
            replace(PIN, key=SECRET)
    assert SECRET not in str(invalid.value)
