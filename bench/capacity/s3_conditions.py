"""Mutable-pointer behavior shared by the two local S3 replay origins."""

import hashlib


def pointer_etag(data: bytes) -> str:
    # Deliberately opaque, so a client must return the validator it actually received.
    return '"' + hashlib.sha256(data).hexdigest()[:32] + '-fixture"'


def can_replace_pointer(
    current: bytes | None, match: str | None, create: str | None, *, require_condition: bool
) -> bool:
    if create is not None:
        return create == "*" and match is None and current is None
    if match is not None:
        return current is not None and match == pointer_etag(current)
    return not require_condition
