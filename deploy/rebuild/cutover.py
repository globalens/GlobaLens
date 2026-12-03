"""Read the protected source hold and its independent readiness decision.

Only the protected cutover coordinator may create these objects. The submission runner
gets read-only access to this prefix and separate write access to its journal keys.
"""

import hashlib
import json
import re
from collections.abc import Mapping
from typing import Any, cast

from deploy.rebuild.receipts import ReceiptError, read_private_object


def is_sha256(value: object) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _unambiguous_fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate field")
    return fields


class CutoverEvidence:
    def __init__(self, reader: Any, *, release: str, source_generation: str) -> None:
        if not re.fullmatch(r"[0-9a-f]{40}", release) or not is_sha256(source_generation):
            raise ValueError("invalid protected cutover source pins")
        self._reader = reader
        self.release = release
        self.source_generation = source_generation

    def _require(self, key: str, expected: Mapping[str, object], evidence: tuple[str, ...]) -> str:
        raw = read_private_object(self._reader, key)
        if raw is None:
            raise ReceiptError("missing protected cutover evidence")
        try:
            record: object = json.loads(raw, object_pairs_hook=_unambiguous_fields)
        except (ValueError, RecursionError):
            raise ReceiptError("invalid protected cutover evidence") from None
        if not isinstance(record, dict):
            raise ReceiptError("invalid protected cutover evidence")
        fields = cast(dict[str, object], record)
        if (
            set(fields) != set(expected).union(evidence)
            or type(fields.get("v")) is not int
            or any(fields[k] != v for k, v in expected.items())
            or any(not is_sha256(fields[k]) for k in evidence)
        ):
            raise ReceiptError("protected cutover evidence differs from the approved operation")
        return hashlib.sha256(raw).hexdigest()

    def _service_prefix(self, case: Mapping[str, str]) -> str:
        source = hashlib.sha256(case["service"].encode()).hexdigest()
        return f"p1/rebuild-authority/{source}"

    def hold(self, case: Mapping[str, str]) -> str:
        """Bind the approved pre-drain source generation and restorable access record."""
        return self._require(
            self._service_prefix(case) + "/hold.json",
            {"v": 1, **case, "release": self.release, "source_generation": self.source_generation},
            ("prior_access_sha256",),
        )

    def abort_allowed(self, case: Mapping[str, str], hold: str) -> str:
        return self._require(
            f"{self._service_prefix(case)}/{case['operation']}/abort.json",
            {"v": 1, "decision": "abort", "hold_sha256": hold},
            (),
        )

    def ready(self, case: Mapping[str, str], checkpoint: str, hold: str) -> str:
        """Require the coordinator's certification of both fences for this exact archive."""
        prefix = f"{self._service_prefix(case)}/{case['operation']}"
        if read_private_object(self._reader, prefix + "/abort.json") is not None:
            raise ReceiptError("protected cutover abort pending")
        return self.recorded_ready(case, checkpoint, hold)

    def recorded_ready(self, case: Mapping[str, str], checkpoint: str, hold: str) -> str:
        """Revalidate readiness bound to a winning submission, including after a losing abort."""
        prefix = f"{self._service_prefix(case)}/{case['operation']}"
        return self._require(
            prefix + "/ready.json",
            {"v": 1, "hold_sha256": hold, "checkpoint": checkpoint},
            ("database_cut_sha256", "origin_fence_sha256"),
        )
