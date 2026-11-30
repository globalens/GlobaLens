"""Offline protocol for one VPS drill using a private create-only journal.

The sole winner of reserve() owns the one submission opportunity. A restarted runner can only
reconcile a correlated receipt or poll its known task. No endpoint or provider client lives here.
"""

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal, cast
from uuid import UUID

from deploy.rebuild.receipts import DirectoryReceipts, ReceiptStore

Action = Literal["poll", "operator", "reconcile", "failed", "verify_guest"]
ACTIVE = {"todo", "doing"}
INTERVENTION = {"blocked", "paused", "waitingAck"}
TERMINAL = {"error", "cancelled", "done"}
_MISSING = object()


@dataclass(frozen=True, repr=False)
class Intent:
    operation: str
    service: str
    request_sha256: str
    poll_until: datetime

    def __post_init__(self) -> None:
        if str(UUID(self.operation)) != self.operation or not self.service:
            raise ValueError("invalid intent identity")
        if (
            not re.fullmatch(r"[0-9a-f]{64}", self.request_sha256)
            or self.poll_until.utcoffset() is None
        ):
            raise ValueError("invalid intent digest or deadline")


@dataclass(frozen=True, repr=False)
class SubmissionReceipt:
    """Trusted evidence from this specific submission. A task listing cannot supply this binding."""

    service: str
    operation: str
    request_sha256: str
    task_id: int


@dataclass(frozen=True, repr=False)
class Checkpoint:
    """Independently approved release and hash-addressed receipt from a verified P1 checkpoint."""

    release: str
    key: str

    def __post_init__(self) -> None:
        if not re.fullmatch(r"[0-9a-f]{40}", self.release) or not re.fullmatch(
            r"p1/checkpoints/[0-9a-f]{64}\.json", self.key
        ):
            raise ValueError("invalid rebuild release or checkpoint reference")


class Journal:
    def __init__(
        self, directory: Path | ReceiptStore, case: Intent, *, checkpoint: Checkpoint | None = None
    ) -> None:
        if not isinstance(directory, Path) and checkpoint is None:
            raise ValueError("shared rebuild receipts require a verified checkpoint reference")
        self.directory = directory if isinstance(directory, Path) else None
        self._store = DirectoryReceipts(directory) if isinstance(directory, Path) else directory
        self.case = case
        self._checkpoint = checkpoint
        self.prefix = hashlib.sha256(case.service.encode()).hexdigest()

    def _save_once(self, name: str, record: object) -> bool:
        return self._store.create(
            f"{self.prefix}.{name}.json", json.dumps(record, sort_keys=True).encode()
        )

    def _load(self, name: str) -> object:
        raw = self._store.read(f"{self.prefix}.{name}.json")
        if raw is None:
            return _MISSING
        try:
            return json.loads(raw)
        except (ValueError, RecursionError):
            raise ValueError("invalid rebuild journal record") from None

    def _intent(self) -> dict[str, str]:
        record = {
            "operation": self.case.operation,
            "service": self.case.service,
            "request_sha256": self.case.request_sha256,
            "poll_until": self.case.poll_until.isoformat(),
        }
        if self._checkpoint is not None:
            record.update(release=self._checkpoint.release, checkpoint=self._checkpoint.key)
        return record

    def reserve(self, now: datetime) -> bool:
        """Persist intent *before* a fake POST. False means this service is already reserved."""
        if now >= self.case.poll_until:
            return False
        if not self._save_once("intent", self._intent()):
            return False
        self._require_intent()
        return True

    def _require_intent(self) -> None:
        record = self._load("intent")
        if record is _MISSING:
            raise FileNotFoundError("missing rebuild intent")
        if record != self._intent():
            raise ValueError("intent differs from the reserved operation")

    def _receipt(self, task_id: int) -> SubmissionReceipt:
        return SubmissionReceipt(
            self.case.service, self.case.operation, self.case.request_sha256, task_id
        )

    def _read_task_id(self) -> int | None:
        record = self._load("receipt")
        if record is _MISSING:
            return None
        task_id = (
            cast("dict[str, object]", record).get("task_id") if isinstance(record, dict) else None
        )
        if type(task_id) is not int or task_id < 1 or record != asdict(self._receipt(task_id)):
            raise ValueError("invalid recorded submission receipt")
        return task_id

    def recover(self, receipt: SubmissionReceipt) -> None:
        """Restore a separately authenticated receipt for the original POST after response loss."""
        self._require_intent()
        if (
            type(receipt.task_id) is not int
            or receipt.task_id < 1
            or receipt != self._receipt(receipt.task_id)
        ):
            raise ValueError("submission receipt does not match the intent")
        self._save_once("receipt", asdict(receipt))
        if self._read_task_id() != receipt.task_id:
            raise ValueError("conflicting submission receipt")

    def resume(self, now: datetime) -> Action:
        self._require_intent()
        if self._read_task_id() is None:
            return "reconcile"
        state = self._load("terminal")
        if state is _MISSING:
            return "operator" if now >= self.case.poll_until else "poll"
        if not isinstance(state, str) or state not in TERMINAL:
            raise ValueError("invalid recorded terminal state")
        return "verify_guest" if state == "done" else "failed"

    def record_post_response(
        self, service: str, task: Mapping[str, object], now: datetime
    ) -> Action:
        """Only the response to the original POST on this service binds its returned id."""
        task_id, _ = self._task(service, task)
        self.recover(self._receipt(task_id))
        return self.observe(service, task, now)

    def observe(self, service: str, task: Mapping[str, object], now: datetime) -> Action:
        """Read the task for the reserved service and recorded id."""
        self._require_intent()
        task_id, state = self._task(service, task)
        known_id = self._read_task_id()
        if known_id is None:
            raise ValueError("missing original submission receipt")
        if task_id != known_id:
            raise ValueError("task id differs from recorded id")
        if state in TERMINAL:
            self._save_once("terminal", state)
            if self._load("terminal") != state:
                raise ValueError("conflicting terminal task states")
        action = self.resume(now)
        return "operator" if action == "poll" and state in INTERVENTION else action

    def _task(self, service: str, task: Mapping[str, object]) -> tuple[int, str]:
        if service != self.case.service:
            raise ValueError("provider task belongs to a different service")
        task_id, state = task.get("id"), task.get("state")
        if task.get("type") != "reinstallVm" or type(task_id) is not int or task_id < 1:
            raise ValueError("invalid provider rebuild task identity")
        if not isinstance(state, str) or state not in ACTIVE | INTERVENTION | TERMINAL:
            raise ValueError("unrecognized provider task state")
        return task_id, state
