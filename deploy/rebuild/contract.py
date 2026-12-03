"""Render the OVH US VPS rebuild body locally. No transport or executable entry point."""

import base64
import gzip
import hashlib
import json
import re
from collections.abc import Collection
from dataclasses import dataclass, field

from deploy.firstboot.firstboot import BootError, parse_token


@dataclass(frozen=True)
class SourcePins:
    """Derived independently from the protected release, outside the request renderer."""

    release: str
    template: str
    program: str
    firewall: str


@dataclass(frozen=True)
class RebuildRequest:
    image_id: str
    _script: str = field(repr=False)

    def body(self) -> dict[str, str]:
        """Sensitive OVH payload. Keep it out of receipts, artifacts and provider debug logs."""
        return {"imageId": self.image_id, "postInstallScript": self._script}

    @property
    def sha256(self) -> str:
        wire = json.dumps(self.body(), sort_keys=True, separators=(",", ":")).encode()
        return hashlib.sha256(wire).hexdigest()


def render_request(
    image_id: str,
    available_image_ids: Collection[str],
    pins: SourcePins,
    template: bytes,
    program: bytes,
    firewall: bytes,
    token: bytes,
    token_sha256: str,
) -> RebuildRequest:
    """Use catalog IDs for this service and verify approved bytes before rendering Bash."""
    if isinstance(available_image_ids, str) or not image_id or image_id not in available_image_ids:
        raise ValueError("image is absent from the available images for this VPS")
    if not re.fullmatch(r"[0-9a-f]{40}", pins.release):
        raise ValueError("a full approved release commit is required")
    for data, digest in (
        (template, pins.template),
        (program, pins.program),
        (firewall, pins.firewall),
        (token, token_sha256),
    ):
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("approved input digest differs")
    try:
        parse_token(token.decode("ascii"))
    except (BootError, UnicodeError):
        raise ValueError("invalid one-time token") from None
    replacements = {
        "RELEASE": pins.release,
        "PROGRAM": base64.b64encode(gzip.compress(program, mtime=0)).decode("ascii"),
        "FIREWALL": base64.b64encode(gzip.compress(firewall, mtime=0)).decode("ascii"),
        "TOKEN": base64.b64encode(token).decode("ascii"),
        "PROGRAM_SHA": pins.program,
        "FIREWALL_SHA": pins.firewall,
        "TOKEN_SHA": token_sha256,
    }
    script = re.sub(r"@([A-Z_]+)@", lambda m: replacements[m[1]], template.decode("utf-8"))
    return RebuildRequest(image_id, script)
