"""Private P1 checkpoint transport for protected orchestration. No CLI or implicit credentials.

Use a CDN origin read client for the independent pointer and a separate exports client. A
caller must hold the writer/migration fence from pointer capture through checkpoint acceptance.
"""

import base64
import hashlib
import json
import re
import stat
import tempfile
from collections.abc import Callable, Generator
from contextlib import closing, contextmanager
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from typing import Any, BinaryIO, cast

from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from worker.manifest import read_now

from db.rebuild.admission import Conn, ReadDecision, SourceCut, require_drained

EXPORTS = "globalens-exports"
CDN = "globalens-cdn"
HEX = "[0-9a-f]{64}"
ARCHIVE = re.compile(rf"p1/({HEX})/({HEX})\.dump")
CHECKPOINT = re.compile(rf"p1/checkpoints/({HEX})\.json")
MANIFEST = re.compile(r"live/dt=\d{4}-\d{2}-\d{2}/manifest/[0-9a-f]{32}\.json", re.ASCII)
POINTER_LIMIT = 64 * 1024  # Same input bound as the node role guard reads from the public plane.
RECEIPT_LIMIT = POINTER_LIMIT * 2  # Base64 plus the fixed receipt fields.
SINGLE_PUT_LIMIT = (5 * 1024 - 5) * 1024**2  # R2's documented single-PUT ceiling.
CHUNK = 1024 * 1024
RestoreCheck = Callable[[Path, Path | None], int]


@dataclass(frozen=True)
class RetainedPointer:
    data: bytes | None = field(repr=False)

    def __post_init__(self) -> None:
        if self.data is None:
            return
        if len(self.data) > POINTER_LIMIT:
            raise ValueError("retained pointer exceeds the node read limit")
        try:
            pointer = read_now(self.data)
            if (
                type(pointer.seq) is int
                and pointer.seq > 0
                and MANIFEST.fullmatch(pointer.manifest)
            ):
                return
        except (ValueError, KeyError, TypeError, AttributeError):
            pass
        raise ValueError("invalid retained publication pointer")


def _copy(source: Any, target: BinaryIO, limit: int) -> tuple[int, str]:
    length = 0
    digest = hashlib.sha256()
    while chunk := source.read(min(CHUNK, limit - length + 1)):
        length += len(chunk)
        if length > limit:
            raise ValueError("checkpoint object exceeds its size limit")
        digest.update(chunk)
        target.write(chunk)
    return length, digest.hexdigest()


def _get(client: Any, bucket: str, key: str, target: BinaryIO, limit: int) -> tuple[int, str]:
    response = client.get_object(Bucket=bucket, Key=key)
    with closing(response["Body"]) as body:
        size = response["ContentLength"]
        if type(size) is not int or not 0 <= size <= limit:
            raise ValueError("unexpected checkpoint object length")
        count, digest = _copy(body, target, size)
        if count != size:
            raise ValueError("truncated checkpoint object")
        return count, digest


def capture_pointer(cdn_reader: Any) -> RetainedPointer:
    data = BytesIO()
    try:
        _get(cdn_reader, CDN, "now.json", data, POINTER_LIMIT)
    except ClientError as error:
        if (
            error.response["Error"]["Code"] == "NoSuchKey"
            and error.response["ResponseMetadata"]["HTTPStatusCode"] == 404
        ):
            return RetainedPointer(None)
        raise
    return RetainedPointer(data.getvalue())


def capture_planned_pointer(
    control: Conn, reader: Conn, cut: SourceCut, read_decision: ReadDecision, cdn_reader: Any
) -> RetainedPointer:
    """Match the drained source's highest reservation to the actual CDN origin.

    The coordinator must independently establish custody of every possible pointer writer.
    This comparison detects outstanding reservations; it cannot establish exclusive custody.
    Ordinary backup/restore may retain a higher burned reservation.
    """
    require_drained(control, reader, cut, read_decision)
    pointer = capture_pointer(cdn_reader)
    tip = reader.execute(
        "select seq, manifest_key, finished_at is not null from ingest.publish_pass "
        "order by seq desc limit 1"
    ).fetchone()
    expected = None
    if pointer.data is not None:
        visible = read_now(pointer.data)
        expected = (visible.seq, "cdn/" + visible.manifest, True)
    if tip != expected:
        raise ValueError("highest publication reservation differs from the finished origin pointer")
    require_drained(control, reader, cut, read_decision)
    return pointer


def _put(exports: Any, key: str, data: BinaryIO, size: int, content_type: str) -> None:
    try:
        exports.put_object(
            Bucket=EXPORTS,
            Key=key,
            Body=data,
            ContentLength=size,
            ContentType=content_type,
            CacheControl="private, no-store",
            IfNoneMatch="*",
        )
    except ClientError as error:
        # The caller always reads back and verifies the stored object, even after a conflict.
        if error.response["Error"]["Code"] not in {
            "PreconditionFailed",
            "ObjectLockedByBucketPolicy",
        }:
            raise


def _archive_digest(key: str) -> str:
    match = ARCHIVE.fullmatch(key)
    if not match:
        raise ValueError("invalid P1 archive key")
    return match[2]


def _private_parent(directory: Path) -> Path:
    mode = directory.lstat().st_mode
    if not stat.S_ISDIR(mode) or stat.S_IMODE(mode) != 0o700:
        raise ValueError("checkpoint staging requires a private directory (0700)")
    return directory


def _inputs(
    exports: Any, root: Path, key: str, size: int, pointer: RetainedPointer
) -> tuple[Path, Path | None]:
    digest = _archive_digest(key)
    if type(size) is not int or not 5 <= size <= SINGLE_PUT_LIMIT:
        raise ValueError("invalid archive size")
    archive = root / key
    archive.parent.mkdir(parents=True)
    with archive.open("xb") as file:
        archive.chmod(0o600)
        if _get(exports, EXPORTS, key, file, size) != (size, digest):
            raise ValueError("downloaded archive digest or length differs")
    if pointer.data is None:
        return archive, None
    retained = root / "now.json"
    with retained.open("xb") as file:
        retained.chmod(0o600)
        file.write(pointer.data)
    return archive, retained


def store_checkpoint(
    exports: Any,
    cdn_reader: Any,
    staging: Path,
    archive_root: Path,
    archive_key: str,
    pointer: RetainedPointer,
    verify_restore: RestoreCheck,
) -> str:
    """Return an eligible checkpoint key only after an actual successful disposable restore.

    verify_restore must run db/rebuild/restore.sh on a freshly migrated disposable database and
    return its integer exit status. It receives the read-back archive and independent pointer.
    """
    expected = _archive_digest(archive_key)
    local = _private_parent(archive_root).resolve() / archive_key
    if local.resolve(strict=True) != local or not stat.S_ISREG(local.lstat().st_mode):
        raise ValueError("invalid private archive path")
    with tempfile.TemporaryDirectory(dir=_private_parent(staging)) as folder:
        root = Path(folder)
        with tempfile.TemporaryFile(dir=root) as frozen:
            with local.open("rb") as source:
                size, digest = _copy(source, frozen, SINGLE_PUT_LIMIT)
            frozen.seek(0)
            if digest != expected or frozen.read(5) != b"PGDMP":
                raise ValueError("invalid local archive or digest")
            frozen.seek(0)
            _put(exports, archive_key, frozen, size, "application/octet-stream")
        path, now = _inputs(exports, root, archive_key, size, pointer)
        status = verify_restore(path, now)
        if type(status) is not int or status != 0:
            raise ValueError("disposable database restore preflight failed")
        if capture_pointer(cdn_reader) != pointer:
            raise ValueError("origin pointer changed during checkpoint")
        receipt = json.dumps(
            {
                "v": 1,
                "archive": archive_key,
                "size": size,
                "origin_pointer": None
                if pointer.data is None
                else base64.b64encode(pointer.data).decode("ascii"),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("ascii")
        ref = f"p1/checkpoints/{hashlib.sha256(receipt).hexdigest()}.json"
        _put(exports, ref, BytesIO(receipt), len(receipt), "application/json")
        readback = BytesIO()
        _get(exports, EXPORTS, ref, readback, len(receipt))
        if readback.getvalue() != receipt:
            raise ValueError("checkpoint receipt read-back mismatch")
        return ref


@contextmanager
def restore_inputs(
    exports_reader: Any, cdn_reader: Any, staging: Path, checkpoint_key: str
) -> Generator[tuple[Path, Path | None]]:
    """Rehydrate the trusted checkpoint into private scratch."""
    match = CHECKPOINT.fullmatch(checkpoint_key)
    if not match:
        raise ValueError("invalid private checkpoint key")
    with tempfile.TemporaryDirectory(dir=_private_parent(staging)) as folder:
        data = BytesIO()
        _, digest = _get(exports_reader, EXPORTS, checkpoint_key, data, RECEIPT_LIMIT)
        if digest != match[1]:
            raise ValueError("checkpoint receipt digest differs")
        value: object = json.loads(data.getvalue())
        if not isinstance(value, dict):
            raise ValueError("invalid checkpoint receipt")
        record = cast("dict[str, object]", value)
        if set(record) != {"v", "archive", "size", "origin_pointer"}:
            raise ValueError("invalid checkpoint receipt fields")
        version, key, size, origin = (
            record["v"],
            record["archive"],
            record["size"],
            record["origin_pointer"],
        )
        if (
            type(version) is not int
            or version != 1
            or not isinstance(key, str)
            or type(size) is not int
        ):
            raise ValueError("invalid checkpoint receipt fields")
        if origin is not None and not isinstance(origin, str):
            raise ValueError("invalid checkpoint pointer record")
        try:
            pointer = RetainedPointer(
                None if origin is None else base64.b64decode(origin, validate=True)
            )
        except ValueError:
            raise ValueError("invalid checkpoint pointer bytes") from None
        inputs = _inputs(exports_reader, Path(folder), key, size, pointer)
        if capture_pointer(cdn_reader) != pointer:
            raise ValueError("origin pointer changed since checkpoint")
        yield inputs
