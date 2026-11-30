"""Create-only storage for the private P1 service reservation, task receipt and terminal state."""

import os
import re
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Protocol, cast

_EXPORTS = "globalens-exports"
_LIMIT = 8192


class ReceiptError(RuntimeError):
    """The private store did not confirm the requested operation."""


class ReceiptStore(Protocol):
    def create(self, name: str, data: bytes) -> bool:
        """True only when this request won the atomic, durable create."""
        ...

    def read(self, name: str) -> bytes | None: ...


class DirectoryReceipts:
    """The original private-directory rehearsal, retaining its existing names and bytes."""

    def __init__(self, directory: Path) -> None:
        self.directory = directory

    def create(self, name: str, data: bytes) -> bool:
        with tempfile.NamedTemporaryFile(dir=self.directory) as staged:
            staged.write(data)
            staged.flush()
            os.fsync(staged.fileno())
            try:
                os.link(staged.name, self.directory / name)
            except FileExistsError:
                return False
            directory_fd = os.open(self.directory, os.O_RDONLY)
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
        return True

    def read(self, name: str) -> bytes | None:
        try:
            return (self.directory / name).read_bytes()
        except FileNotFoundError:
            return None


def _key(name: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{64}\.(intent|receipt|terminal)\.json", name):
        raise ValueError("invalid rebuild receipt name")
    return "p1/rebuild/" + name


def _matches(error: Exception, status: int, code: str) -> bool:
    response: Any = getattr(error, "response", None)
    if not isinstance(response, Mapping):
        return False
    fields = cast(Mapping[str, Any], response)
    meta: Any = fields.get("ResponseMetadata")
    detail: Any = fields.get("Error")
    return (
        isinstance(meta, Mapping)
        and isinstance(detail, Mapping)
        and cast(Mapping[str, Any], meta).get("HTTPStatusCode") == status
        and cast(Mapping[str, Any], detail).get("Code") == code
    )


class ExportsReceipts:
    """Use the already-authenticated private exports S3 client supplied by a protected caller."""

    def __init__(self, exports: Any) -> None:
        self._exports = exports

    def create(self, name: str, data: bytes) -> bool:
        key = _key(name)
        if len(data) > _LIMIT:
            raise ValueError("rebuild receipt exceeds its size limit")
        try:
            response = self._exports.put_object(
                Bucket=_EXPORTS,
                Key=key,
                Body=data,
                ContentLength=len(data),
                ContentType="application/json",
                CacheControl="private, no-store",
                IfNoneMatch="*",
            )
            if response["ResponseMetadata"]["HTTPStatusCode"] == 200:
                return True
        except Exception as error:
            if _matches(error, 412, "PreconditionFailed"):
                return False
        # A lost reply could mean the intent exists. Equal bytes cannot establish ownership.
        raise ReceiptError("private receipt creation unconfirmed; reconcile the recorded operation")

    def read(self, name: str) -> bytes | None:
        key = _key(name)
        return read_private_object(self._exports, key)


def read_private_object(exports: Any, key: str) -> bytes | None:
    """Bounded read from the private exports bucket, independent of write credentials."""
    try:
        response = exports.get_object(Bucket=_EXPORTS, Key=key)
    except Exception as error:
        if _matches(error, 404, "NoSuchKey"):
            return None
        raise ReceiptError("private rebuild receipt unavailable") from None
    try:
        body = response["Body"]
        try:
            size = response["ContentLength"]
            status = response["ResponseMetadata"]["HTTPStatusCode"]
            if status == 200 and type(size) is int and 0 < size <= _LIMIT:
                data = body.read(size + 1)
                if isinstance(data, bytes) and len(data) == size:
                    return data
        finally:
            body.close()
    except Exception:
        raise ReceiptError("private rebuild receipt unreadable") from None
    raise ReceiptError("private rebuild receipt unavailable or invalid")
