"""The worker's bucket-scoped R2 clients. No R2 credentials are needed for local replay."""

from __future__ import annotations

import re
from collections.abc import Mapping
from contextlib import closing
from pathlib import Path
from typing import Any, cast

from botocore.config import Config  # pyright: ignore[reportMissingTypeStubs]
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from botocore.session import Session  # pyright: ignore[reportMissingTypeStubs]

from worker.store import POINTER_KEY, ConditionalWrite, PointerVersion, PointerWriteError, valid_key

_BUCKETS = {"raw", "lake", "cdn"}
_ROLE_BUCKETS = {"work": ("raw", "lake"), "publish": ("lake", "cdn")}


def _strong_etag(value: object) -> str:
    # HTTP opaque-tag grammar. Do not strip quotes, synthesize a digest or accept wildcards.
    if not isinstance(value, str) or not re.fullmatch(r'"[\x21\x23-\x7e\x80-\xff]*"', value):
        raise ValueError("pointer has no strong quoted ETag")
    return value


def bucket_client(
    account: str, access_id: str, secret: str, *, session_token: str | None = None
) -> Any:
    """Explicit mount credentials, verified HTTPS and a single whole-object request per PUT."""
    if not re.fullmatch(r"[0-9a-f]{32}", account):
        raise ValueError("invalid R2 account ID")
    # Botocore generates operation methods at runtime from its bundled S3 model.
    session: Any = Session()
    return session.create_client(
        "s3",
        endpoint_url=f"https://{account}.r2.cloudflarestorage.com",
        region_name="auto",
        aws_access_key_id=access_id,
        aws_secret_access_key=secret,
        aws_session_token=session_token,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            connect_timeout=5,
            read_timeout=30,
            retries={"mode": "standard", "total_max_attempts": 1 if session_token else 3},
        ),
    )


def role_store(role: str, account: str, secrets: Path) -> R2Store:
    if role not in _ROLE_BUCKETS:
        raise ValueError("role does not use R2")
    clients: dict[str, Any] = {}
    for bucket in _ROLE_BUCKETS[role]:
        try:
            access_id, secret = (
                (secrets / f"r2_{bucket}_{field}").read_text(encoding="ascii").strip()
                for field in ("access_key_id", "secret_access_key")
            )
        except (OSError, UnicodeError):
            raise ValueError(f"unreadable R2 credential for {bucket}") from None
        if not access_id or not secret:
            raise ValueError(f"empty R2 credential for {bucket}")
        clients[bucket] = bucket_client(account, access_id, secret)
    return R2Store(clients)


class R2Store:
    def __init__(self, clients: Mapping[str, Any]) -> None:
        self._clients = dict(clients)

    def _target(self, key: str) -> tuple[Any, dict[str, str]]:
        bucket, _, path = key.partition("/")
        if not path or not valid_key(key) or bucket not in _BUCKETS or bucket not in self._clients:
            raise ValueError("invalid object key or unavailable R2 bucket")
        return self._clients[bucket], {"Bucket": f"globalens-{bucket}", "Key": path}

    def get(self, key: str) -> bytes | None:
        client, target = self._target(key)
        try:
            response = client.get_object(**target)
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "NoSuchKey":
                return None
            raise
        with closing(response["Body"]) as body:
            return body.read()

    def read_pointer(self) -> PointerVersion | None:
        client, target = self._target(POINTER_KEY)
        try:
            response = client.get_object(**target)
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "NoSuchKey":
                return None
            raise
        with closing(response["Body"]) as body:
            etag = _strong_etag(response.get("ETag"))
            return PointerVersion(body.read(), etag)

    def put_pointer_if(self, data: bytes, etag: str | None) -> ConditionalWrite:
        client, target = self._target(POINTER_KEY)
        condition = {"IfNoneMatch": "*"} if etag is None else {"IfMatch": _strong_etag(etag)}
        try:
            response = client.put_object(
                **target,
                **condition,
                Body=data,
                ContentType="application/json",
                CacheControl="public, max-age=15, s-maxage=15",
            )
        except ClientError as exc:
            response = cast(dict[str, Any], exc.response)
            metadata: dict[str, Any] = response["ResponseMetadata"]
            code = response["Error"]["Code"]
            attempts = 1 + int(metadata.get("RetryAttempts", 0))
            if code != "PreconditionFailed" or metadata["HTTPStatusCode"] != 412:
                raise PointerWriteError(code, attempts) from exc
            return ConditionalWrite(False, attempts)
        metadata = response["ResponseMetadata"]
        return ConditionalWrite(True, 1 + int(metadata.get("RetryAttempts", 0)))

    def exists(self, key: str) -> bool:
        client, target = self._target(key)
        try:
            client.head_object(**target)
        except ClientError as exc:
            if exc.response["Error"]["Code"] in {"NoSuchKey", "404", "NotFound"}:
                return False
            raise
        return True

    def put(self, key: str, data: bytes) -> None:
        if key == POINTER_KEY:
            raise ValueError("use put_pointer_if to publish the CDN pointer")
        client, target = self._target(key)
        public = target["Bucket"] == "globalens-cdn"
        immutable = not public or target["Key"].startswith(("live/", "journal/"))
        cache = "private, no-store"
        if public:
            cache = (
                "public, max-age=172800, immutable"
                if immutable
                else "public, max-age=15, s-maxage=15"
            )
        content_type = "application/json" if key.endswith(".json") else "application/octet-stream"
        try:
            client.put_object(
                **target,
                Body=data,
                ContentType=content_type,
                CacheControl=cache,
                **({"IfNoneMatch": "*"} if immutable else {}),
            )
        except ClientError as exc:
            # R2 gives a locked object precedence over a failing create-only precondition.
            if not immutable or exc.response["Error"]["Code"] not in {
                "PreconditionFailed",
                "ObjectLockedByBucketPolicy",
            }:
                raise
            if self.get(key) != data:
                raise ValueError("immutable object contains different bytes") from exc
