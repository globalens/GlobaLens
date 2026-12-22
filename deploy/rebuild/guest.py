"""Select the P1 guest's verified restore inputs. The protected caller controls the receiver."""

from pathlib import Path
from typing import Any

from worker.prodlock import parse_lock

from db.rebuild.checkpoint import RestoreCheck, RetainedPointer, capture_pointer, restore_inputs
from deploy.rebuild.cutover import CutoverEvidence
from deploy.rebuild.journal import Checkpoint, Intent, Journal
from deploy.rebuild.receipts import ExportsReceipts, ReceiptError
from deploy.release import git

REPORTS = "deploy/compose/node-paid/reports.yaml"


def _require_held_release(checkout: Path, approval: str) -> None:
    # The later approval commit pins the lock. Image digests and recipes belong to its build source.
    if git(checkout, "rev-parse", "HEAD").decode().strip() != approval:
        raise ReceiptError("guest approval commit differs")
    approved = git(checkout, "show", f"{approval}:deploy/prod.lock")
    if (checkout / "deploy/prod.lock").read_bytes() != approved:
        raise ReceiptError("guest lock differs from the approved commit")
    lock = parse_lock(approved.decode())
    if lock.release is None:
        raise ReceiptError("guest requires a release with pinned images")
    if git(checkout, "cat-file", "-t", lock.release.source).strip() != b"commit":
        raise ReceiptError("guest image source must be a commit")
    git(checkout, "merge-base", "--is-ancestor", lock.release.source, approval)
    required = {"poll", "work", "publish", "cloudflared"}
    if git(checkout, "ls-tree", "--name-only", lock.release.source, "--", REPORTS):
        required.add("reports")
    if lock.drill is None or lock.drill.node != "paid" or not required <= lock.drill.services:
        raise ReceiptError("guest drill must hold all P1 receiver services")


def planned_guest_restore(
    journal_reader: Any,
    case: Intent,
    cutover: CutoverEvidence,
    checkout: Path,
    exports_reader: Any,
    cdn_reader: Any,
    staging: Path,
    restore: RestoreCheck,
) -> None:
    """Give the existing restore.sh adapter the archive and pointer named by the completed case.

    The protected caller pins the target transport, keeps only its database and migrations running,
    and holds the checkout read-only through guest verification. A callback failure or lost reply
    leaves the drill held. This operation supplies neither an acknowledgement nor promotion.
    """
    journal = Journal(ExportsReceipts(journal_reader), case, cutover=cutover)

    def binding() -> Checkpoint:
        value = journal.completed_guest_checkpoint()
        _require_held_release(checkout, value.release)
        return value

    pin = binding()
    with restore_inputs(exports_reader, cdn_reader, staging, pin.key) as (dump, pointer):
        if binding() != pin:
            raise ReceiptError("guest reservation changed during download")
        retained = RetainedPointer(None if pointer is None else pointer.read_bytes())
        status = restore(dump, pointer)
        if type(status) is not int or status != 0:
            raise ReceiptError("guest database restore failed")
        if capture_pointer(cdn_reader) != retained or binding() != pin:
            raise ReceiptError("guest restore continuity unconfirmed")
