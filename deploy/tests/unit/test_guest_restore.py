"""A planned guest takes its archive exclusively from the completed and independently held case."""

import hashlib
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from db.rebuild.checkpoint import capture_pointer, store_checkpoint
from db.tests.checkpoint_bucket import Bucket as ArchiveOrigin
from db.tests.unit.test_checkpoint import NOW as VISIBLE_POINTER
from deploy.rebuild.cutover import CutoverEvidence
from deploy.rebuild.guest import planned_guest_restore
from deploy.rebuild.journal import Checkpoint, Journal
from deploy.rebuild.receipts import ExportsReceipts, ReceiptError
from deploy.tests.docker.test_release import git
from deploy.tests.unit.test_rebuild_receipts import CASE, NOW, TASK, Authority, Bucket
from deploy.tests.unit.test_release import evidence, run

HELD = ("poll", "work", "publish", "cloudflared", "reports")


def approval(path: Path, held: tuple[str, ...] = HELD, *, reports: bool = True) -> str:
    work = path / "deploy/compose/node-paid"
    work.mkdir(parents=True)
    (work / "compose.yaml").write_text("services: {}\n")
    if reports:
        (work / "reports.yaml").write_text("services: {}\n")
    git(path, "init", "--quiet")
    git(path, "add", "deploy")
    git(path, "commit", "-qm", "build source")
    source = git(path, "rev-parse", "HEAD")
    lock = path / "deploy/prod.lock"
    lock.write_text(f'primary = "paid"\n[drill]\nnode = "paid"\nservices = {json.dumps(held)}\n')
    blobs = path / "evidence"
    blobs.mkdir()
    evidence(blobs, source)
    proposed = run("propose", "--lock", lock, "--source", source, "--evidence", blobs)
    assert proposed.returncode == 0
    lock.write_text(proposed.stdout)
    git(path, "add", "deploy/prod.lock")
    git(path, "commit", "-qm", "approve held release")
    return git(path, "rev-parse", "HEAD")


def records(
    root: Path, pin: Checkpoint, *, abort: bool = False
) -> tuple[Bucket, Authority, Journal]:
    root.mkdir()
    storage = Bucket(root)
    authority = Authority(CASE, pin, abort=abort)
    cutover = CutoverEvidence(authority, release=pin.release, source_generation="d" * 64)
    journal = Journal(ExportsReceipts(storage), CASE, checkpoint=pin, cutover=cutover)
    if abort:
        assert journal.confirm_abort()
        return storage, authority, journal
    assert journal.reserve(NOW)
    assert (
        journal.record_post_response(CASE.service, TASK | {"state": "done"}, NOW) == "verify_guest"
    )
    return storage, authority, journal


def backup(raw: bytes, path: Path, exports: ArchiveOrigin, origin: ArchiveOrigin) -> str:
    raw = b"PGDMP" + raw
    key = "p1/" + "a" * 64 + "/" + hashlib.sha256(raw).hexdigest() + ".dump"
    archive = path / key
    archive.parent.mkdir(parents=True, exist_ok=True)
    archive.write_bytes(raw)
    return store_checkpoint(
        exports, origin, path, path, key, capture_pointer(origin), lambda _dump, _pointer: 0
    )


@pytest.mark.parametrize("reports", [True, False])
def test_checkpoint_comes_from_winning_case_and_distinct_approval(
    tmp_path: Path, reports: bool
) -> None:
    exports, origin = ArchiveOrigin("globalens-exports"), ArchiveOrigin("globalens-cdn")
    stale = backup(b"earlier valid backup", tmp_path, exports, origin)
    current = backup(b"current valid backup", tmp_path, exports, origin)
    assert current != stale
    repo = tmp_path / "guest"
    approved = approval(repo, HELD if reports else HELD[:-1], reports=reports)
    pin = Checkpoint(approved, current)
    storage, authority, _ = records(tmp_path / "journal", pin)
    cutover = CutoverEvidence(authority, release=approved, source_generation="d" * 64)
    restored: list[bytes] = []

    def restore(dump: Path, pointer: Path | None) -> int:
        assert pointer is None
        restored.append(dump.read_bytes())
        return 0

    planned_guest_restore(storage, CASE, cutover, repo, exports, origin, tmp_path, restore)
    authority.abort = True
    assert not Journal(ExportsReceipts(storage), CASE, cutover=cutover).confirm_abort()
    planned_guest_restore(storage, CASE, cutover, repo, exports, origin, tmp_path, restore)
    assert restored == [b"PGDMPcurrent valid backup"] * 2


@pytest.mark.parametrize(
    "fault",
    [
        "legacy",
        "abort",
        "task",
        "terminal",
        "no-task",
        "no-terminal",
        "generation",
        "head",
        "hold",
        "ready",
        "lock",
    ],
)
def test_unbound_guest_never_calls_restore(tmp_path: Path, fault: str) -> None:
    exports, origin = ArchiveOrigin("globalens-exports"), ArchiveOrigin("globalens-cdn")
    pin = Checkpoint(
        approval(tmp_path / "guest"), backup(b"valid archive", tmp_path, exports, origin)
    )
    storage, authority, journal = records(tmp_path / "journal", pin, abort=fault == "abort")
    prefix = storage.root / journal.prefix

    def rewrite(kind: str, update: Callable[[dict[str, Any]], None]) -> None:
        path = prefix.with_suffix(f".{kind}.json")
        doc = json.loads(path.read_bytes())
        update(doc)
        path.write_text(json.dumps(doc))

    if fault == "legacy":

        def original_format(doc: dict[str, Any]) -> None:
            del doc["hold_sha256"], doc["ready_sha256"]

        rewrite("intent", original_format)
    elif fault == "task":
        rewrite("receipt", lambda doc: doc.update(operation="not-the-original-operation"))
    elif fault == "terminal":
        prefix.with_suffix(".terminal.json").write_text('"cancelled"')
    elif fault in ("no-task", "no-terminal"):
        prefix.with_suffix(".receipt.json" if fault == "no-task" else ".terminal.json").unlink()
    elif fault == "head":
        git(tmp_path / "guest", "commit", "--allow-empty", "-qm", "later approval")
    elif fault == "hold":
        authority.hold += b" "
    elif fault == "ready":
        authority.ready += b" "
    elif fault == "lock":
        (tmp_path / "guest/deploy/prod.lock").write_text('primary = "paid"\n')
    with pytest.raises((ReceiptError, ValueError)):
        planned_guest_restore(
            storage,
            CASE,
            CutoverEvidence(
                authority,
                release=pin.release,
                source_generation=("a" if fault == "generation" else "d") * 64,
            ),
            tmp_path / "guest",
            exports,
            origin,
            tmp_path,
            lambda _dump, _pointer: pytest.fail("unbound restore was called"),
        )


@pytest.mark.parametrize("omitted", HELD)
def test_every_applicable_service_must_be_held(tmp_path: Path, omitted: str) -> None:
    repo = tmp_path / "guest"
    release = approval(repo, tuple(service for service in HELD if service != omitted))
    pin = Checkpoint(release, "p1/checkpoints/" + "a" * 64 + ".json")
    storage, authority, _ = records(tmp_path / "journal", pin)
    with pytest.raises(ReceiptError, match="drill"):
        planned_guest_restore(
            storage,
            CASE,
            CutoverEvidence(authority, release=pin.release, source_generation="d" * 64),
            repo,
            None,
            None,
            tmp_path,
            lambda _dump, _pointer: pytest.fail("unguarded restore was called"),
        )


@pytest.mark.parametrize(
    "fault", ["callback-failed", "lost-reply", "lock-changed", "ready-changed", "origin-changed"]
)
def test_interruption_or_change_while_restoring_preserves_hold(tmp_path: Path, fault: str) -> None:
    exports, origin = ArchiveOrigin("globalens-exports"), ArchiveOrigin("globalens-cdn")
    repo = tmp_path / "guest"
    pin = Checkpoint(approval(repo), backup(b"valid archive", tmp_path, exports, origin))
    storage, authority, _ = records(tmp_path / "journal", pin)
    cutover = CutoverEvidence(authority, release=pin.release, source_generation="d" * 64)
    prior = {p.name: p.read_bytes() for p in storage.root.iterdir()}
    scratch: list[Path] = []

    def restore(dump: Path, pointer: Path | None) -> int:
        scratch.append(dump)
        assert pointer is None
        if fault == "callback-failed":
            return 3
        if fault == "lost-reply":
            raise TimeoutError("local reply lost")
        if fault == "lock-changed":
            (repo / "deploy/prod.lock").write_text('primary = "paid"\n')
        elif fault == "ready-changed":
            authority.ready += b" "
        else:
            origin.objects["now.json"] = VISIBLE_POINTER
        return 0

    with pytest.raises((ReceiptError, ValueError, TimeoutError)):
        planned_guest_restore(storage, CASE, cutover, repo, exports, origin, tmp_path, restore)
    assert len(scratch) == 1 and not scratch[0].exists()
    assert {p.name: p.read_bytes() for p in storage.root.iterdir()} == prior


def test_changed_authority_during_download_prevents_restore(tmp_path: Path) -> None:
    exports, origin = ArchiveOrigin("globalens-exports"), ArchiveOrigin("globalens-cdn")
    repo = tmp_path / "guest"
    pin = Checkpoint(approval(repo), backup(b"valid archive", tmp_path, exports, origin))
    storage, authority, _ = records(tmp_path / "journal", pin)

    class ChangedDuringDownload:
        def get_object(self, *, Bucket: str, Key: str) -> dict[str, Any]:
            if Key.endswith(".dump"):
                authority.ready += b" "
            return exports.get_object(Bucket=Bucket, Key=Key)

    with pytest.raises(ReceiptError):
        planned_guest_restore(
            storage,
            CASE,
            CutoverEvidence(authority, release=pin.release, source_generation="d" * 64),
            repo,
            ChangedDuringDownload(),
            origin,
            tmp_path,
            lambda _dump, _pointer: pytest.fail("lost authority reached restore"),
        )
