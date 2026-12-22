"""The object store: PUT and GET of whole objects by key.

The interface is the part of R2 the worker uses. `FolderStore` keeps the objects in a local
folder, `MemoryStore` in a dict for tests, and `worker.r2.R2Store` in the configured buckets.
The first key segment is the bucket (`raw/…`, `lake/…`, `cdn/…`).

What the ledger relies on: a PUT is all or nothing, and a second PUT of the same bytes to the
same key changes nothing. `exists` is a HEAD: the publisher asks it before it PUTs an object
that a pass may already have written, because a PUT is a Class A operation and a HEAD is not.

`LoggingStore` wraps a store and appends one line per PUT to a file: the write log that the data
plane's measurement counts against the R2 write budget (docs/design/p1.md §6.6).
"""

import contextlib
import fcntl
import hashlib
import json
import os
import re
import tempfile
import time
from collections.abc import Generator
from dataclasses import dataclass
from pathlib import Path
from threading import RLock
from typing import Protocol

__all__ = [
    "POINTER_KEY",
    "ConditionalWrite",
    "FolderStore",
    "LoggingStore",
    "MemoryStore",
    "ObjectStore",
    "PointerVersion",
    "PointerWriteError",
    "valid_key",
    "write_once",
]

_KEY = re.compile(r"[A-Za-z0-9._=-]+(/[A-Za-z0-9._=-]+)*")


def valid_key(key: str) -> bool:
    return _KEY.fullmatch(key) is not None and all(
        part not in (".", "..") for part in key.split("/")
    )


POINTER_KEY = "cdn/now.json"


def write_once(key: str) -> bool:
    """True for an object that is named after its content. R2 is asked to refuse a second PUT, so
    such an object is never replaced, not even a damaged one by the right bytes."""
    return not key.startswith("cdn/") or key.startswith(("cdn/live/", "cdn/journal/"))


@dataclass(frozen=True, slots=True)
class PointerVersion:
    data: bytes
    etag: str


@dataclass(frozen=True, slots=True)
class ConditionalWrite:
    applied: bool
    attempts: int = 1


class PointerWriteError(RuntimeError):
    """A service error with a known number of conditional PUT attempts."""

    def __init__(self, code: str, attempts: int) -> None:
        super().__init__(f"conditional pointer write failed: {code}")
        self.attempts = attempts


def _local_version(data: bytes | None) -> PointerVersion | None:
    if data is None:
        return None
    return PointerVersion(data, '"' + hashlib.sha256(data).hexdigest() + '"')


class ObjectStore(Protocol):
    def read_pointer(self) -> PointerVersion | None:
        """Read the bytes and strong validator of the same observed now.json."""
        ...

    def put_pointer_if(self, data: bytes, etag: str | None) -> ConditionalWrite:
        """Compare and replace the pointer atomically. None means create only."""
        ...

    def put(self, key: str, data: bytes) -> None:
        """Store `data` under `key`, replacing what was there. In R2 a `write_once` object is not
        replaced: the same bytes change nothing, and other bytes raise ValueError."""
        ...

    def get(self, key: str) -> bytes | None:
        """The object under `key`, or None if there is none."""
        ...

    def exists(self, key: str) -> bool:
        """True if there is an object under `key`."""
        ...


class FolderStore:
    """Objects as files under one folder."""

    def __init__(self, root: Path) -> None:
        self._root = root

    def _path(self, key: str) -> Path:
        if not valid_key(key):
            raise ValueError(f"not an object key: {key!r}")
        return self._root / key

    @contextlib.contextmanager
    def _pointer_lock(self) -> Generator[None]:
        directory = self._path(POINTER_KEY).parent
        directory.mkdir(parents=True, exist_ok=True)
        fd = os.open(directory, os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            os.close(fd)

    def read_pointer(self) -> PointerVersion | None:
        return _local_version(self.get(POINTER_KEY))

    def put_pointer_if(self, data: bytes, etag: str | None) -> ConditionalWrite:
        with self._pointer_lock():
            current = self.read_pointer()
            if (current.etag if current else None) != etag:
                return ConditionalWrite(False)
            self._write(self._path(POINTER_KEY), data)
            return ConditionalWrite(True)

    def put(self, key: str, data: bytes) -> None:
        path = self._path(key)
        if key == POINTER_KEY:
            with self._pointer_lock():
                self._write(path, data)
        else:
            self._write(path, data)

    def _write(self, path: Path, data: bytes) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        # Written beside the object and renamed over it, so a reader sees the old object or
        # the new one and never a part of one.
        handle, partial = tempfile.mkstemp(dir=path.parent, prefix=".put-")
        try:
            with os.fdopen(handle, "wb") as out:
                out.write(data)
                out.flush()
                os.fsync(out.fileno())
            os.replace(partial, path)
            # The rename lives in the folder, so the folder is synced as well.
            folder = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(folder)
            finally:
                os.close(folder)
        except BaseException:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(partial)
            raise

    def get(self, key: str) -> bytes | None:
        path = self._path(key)
        try:
            return path.read_bytes()
        except (FileNotFoundError, IsADirectoryError, NotADirectoryError):
            return None

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()


class MemoryStore:
    """Objects in a dict. For tests, so it refuses what R2 refuses."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self._lock = RLock()

    def read_pointer(self) -> PointerVersion | None:
        with self._lock:
            return _local_version(self.get(POINTER_KEY))

    def put_pointer_if(self, data: bytes, etag: str | None) -> ConditionalWrite:
        with self._lock:
            current = self.read_pointer()
            if (current.etag if current else None) != etag:
                return ConditionalWrite(False)
            self.put(POINTER_KEY, data)
            return ConditionalWrite(True)

    def put(self, key: str, data: bytes) -> None:
        if not valid_key(key):
            raise ValueError(f"not an object key: {key!r}")
        with self._lock:
            if write_once(key) and self.objects.get(key, data) != data:
                raise ValueError("immutable object contains different bytes")
            self.objects[key] = data

    def get(self, key: str) -> bytes | None:
        return self.objects.get(key)

    def exists(self, key: str) -> bool:
        return key in self.objects


class LoggingStore:
    """A store that also appends one JSON line per PUT to `log`: the time (UTC), the key, the
    size and the process. Keys hold hashes, stamps and streams, never a title. Several
    processes may append to one log: each line is written with a single call."""

    def __init__(self, inner: ObjectStore, log: Path) -> None:
        self._inner = inner
        self._log = log

    def put(self, key: str, data: bytes) -> None:
        self._inner.put(key, data)
        self._record(key, len(data))

    def read_pointer(self) -> PointerVersion | None:
        return self._inner.read_pointer()

    def put_pointer_if(self, data: bytes, etag: str | None) -> ConditionalWrite:
        try:
            result = self._inner.put_pointer_if(data, etag)
        except PointerWriteError as exc:
            self._record_pointer(data, exc.attempts)
            raise
        self._record_pointer(data, result.attempts)
        return result

    def _record_pointer(self, data: bytes, attempts: int) -> None:
        for _ in range(attempts):
            self._record(POINTER_KEY, len(data))

    def _record(self, key: str, size: int) -> None:
        line = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "key": key,
            "bytes": size,
            "pid": os.getpid(),
        }
        handle = os.open(self._log, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
        try:
            os.write(handle, (json.dumps(line, sort_keys=True) + "\n").encode())
        finally:
            os.close(handle)

    def get(self, key: str) -> bytes | None:
        return self._inner.get(key)

    def exists(self, key: str) -> bool:
        return self._inner.exists(key)
