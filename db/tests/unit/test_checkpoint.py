"""Exercise checkpoint transfer with no credentials, provider or network."""

import hashlib
import json
import stat
from pathlib import Path
from typing import Any, cast

import pytest
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]

from db.rebuild import checkpoint as cp
from db.tests.checkpoint_bucket import Bucket, failure

DATA = b"PGDMP synthetic archive"
KEY = "p1/" + "a" * 64 + "/" + hashlib.sha256(DATA).hexdigest() + ".dump"
NOW = (
    json.dumps(
        {
            "v": 1,
            "seq": 5,
            "written_at": "2030-01-01T00:00:00Z",
            "streams": {"english": None, "translated": None},
            "manifest": "live/dt=2030-01-01/manifest/" + "b" * 32 + ".json",
        }
    ).encode()
    + b"\n"
)


@pytest.mark.parametrize("present", [True, False])
def test_complete_checkpoint_and_repeated_restore(tmp_path: Path, present: bool) -> None:
    cdn, exports = Bucket("globalens-cdn"), Bucket("globalens-exports")
    if present:
        cdn.objects["now.json"] = NOW
    origin = cp.capture_pointer(cdn)
    archive = tmp_path / KEY
    archive.parent.mkdir(parents=True)
    archive.write_bytes(DATA)
    private = tmp_path / "private"
    private.mkdir(mode=0o700)

    def verify(path: Path, pointer: Path | None) -> int:
        assert path.parts[-3:] == Path(KEY).parts and path.read_bytes() == DATA
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert (None if pointer is None else pointer.read_bytes()) == (NOW if present else None)
        if pointer:
            assert stat.S_IMODE(pointer.stat().st_mode) == 0o600
        return 0

    key = cp.store_checkpoint(exports, cdn, private, tmp_path, KEY, origin, verify)
    assert cp.store_checkpoint(exports, cdn, private, tmp_path, KEY, origin, verify) == key
    assert set(exports.objects) == {KEY, key}
    for _ in range(2):
        with cp.restore_inputs(exports, cdn, private, key) as (path, pointer):
            assert verify(path, pointer) == 0
        assert list(private.iterdir()) == []


@pytest.mark.parametrize(
    ("code", "status"),
    [
        ("AccessDenied", 403),
        ("NoSuchBucket", 404),
        ("404", 404),
        ("SlowDown", 503),
        ("NoSuchKey", 403),
    ],
)
def test_only_authoritative_absence_means_empty(code: str, status: int) -> None:
    cdn = Bucket("globalens-cdn")
    cdn.error = failure(code, status)
    with pytest.raises(ClientError):
        cp.capture_pointer(cdn)
    cdn.error = TimeoutError()
    with pytest.raises(TimeoutError):
        cp.capture_pointer(cdn)


@pytest.mark.parametrize(
    "raw", [b"", b"null", b"{", b'{"v":1,"seq":1,"manifest":"../x"}', b" " * 65537]
)
def test_invalid_origin_is_never_empty(raw: bytes) -> None:
    cdn = Bucket("globalens-cdn")
    cdn.objects["now.json"] = raw
    with pytest.raises(ValueError):
        cp.capture_pointer(cdn)


@pytest.mark.parametrize(
    "key", ["../escape", "p1/../../x", "globalens-cdn/now.json", KEY.replace(".dump", ".sql")]
)
def test_untrusted_paths_rejected_before_io(tmp_path: Path, key: str) -> None:
    cdn, exports = Bucket("globalens-cdn"), Bucket("globalens-exports")
    with pytest.raises(ValueError), cp.restore_inputs(exports, cdn, tmp_path, key):
        pytest.fail("invalid checkpoint used")
    with pytest.raises(ValueError):
        cp.store_checkpoint(
            exports,
            cdn,
            tmp_path,
            tmp_path,
            key,
            cp.capture_pointer(cdn),
            lambda _archive, _pointer: 0,
        )
    assert not exports.objects


def test_preflight_and_changed_origin_withhold_receipt(tmp_path: Path) -> None:
    cdn, exports = Bucket("globalens-cdn"), Bucket("globalens-exports")
    archive = tmp_path / KEY
    archive.parent.mkdir(parents=True)
    archive.write_bytes(DATA)
    origin = cp.capture_pointer(cdn)
    with pytest.raises(ValueError, match="preflight"):
        cp.store_checkpoint(
            exports, cdn, tmp_path, tmp_path, KEY, origin, lambda _archive, _pointer: 1
        )
    cdn.objects["now.json"] = NOW
    with pytest.raises(ValueError, match="changed"):
        cp.store_checkpoint(
            exports, cdn, tmp_path, tmp_path, KEY, origin, lambda _archive, _pointer: 0
        )
    assert set(exports.objects) == {KEY}


def test_wrong_existing_archive_and_corrupt_retrieval_fail_closed(tmp_path: Path) -> None:
    cdn, exports = Bucket("globalens-cdn"), Bucket("globalens-exports")
    origin = cp.capture_pointer(cdn)
    archive = tmp_path / KEY
    archive.parent.mkdir(parents=True)
    archive.write_bytes(DATA)
    exports.objects[KEY] = b"Z" * len(DATA)
    with pytest.raises(ValueError, match="digest"):
        cp.store_checkpoint(
            exports, cdn, tmp_path, tmp_path, KEY, origin, lambda _archive, _pointer: 0
        )
    assert set(exports.objects) == {KEY}
    exports.objects.clear()
    receipt = cp.store_checkpoint(
        exports, cdn, tmp_path, tmp_path, KEY, origin, lambda _archive, _pointer: 0
    )
    for target in (KEY, receipt):
        correct = exports.objects[target]
        exports.objects[target] = correct[:-1]
        with pytest.raises(ValueError), cp.restore_inputs(exports, cdn, tmp_path, receipt):
            pytest.fail("corrupt download used")
        del exports.objects[target]
        with pytest.raises(ClientError), cp.restore_inputs(exports, cdn, tmp_path, receipt):
            pytest.fail("missing download used")
        exports.objects[target] = correct
    assert list(tmp_path.iterdir()) == [tmp_path / "p1"]


@pytest.mark.parametrize(
    "change",
    [
        {"archive": "../outside.dump"},
        {"archive": "p1/" + "f" * 64 + "/../outside.dump"},
        {"v": True},
        {"size": True},
        {"size": cp.SINGLE_PUT_LIMIT + 1},
        {"origin_pointer": "broken%"},
        {"extra": "unexpected"},
        {"origin_pointer": 0},
    ],
)
def test_receipt_cannot_introduce_other_paths_or_silent_absence(
    tmp_path: Path, change: dict[str, object]
) -> None:
    exports, cdn = Bucket("globalens-exports"), Bucket("globalens-cdn")
    body = json.dumps(
        {"v": 1, "size": len(DATA), "archive": KEY, "origin_pointer": None} | change
    ).encode()
    key = "p1/checkpoints/" + hashlib.sha256(body).hexdigest() + ".json"
    exports.objects[key] = body
    with pytest.raises(ValueError), cp.restore_inputs(exports, cdn, tmp_path, key):
        pytest.fail("invalid restore input accepted")
    assert list(tmp_path.iterdir()) == []


def test_unapproved_local_content_stays_off_the_network(tmp_path: Path) -> None:
    exports, cdn = Bucket("globalens-exports"), Bucket("globalens-cdn")
    original = tmp_path / KEY
    original.parent.mkdir(parents=True)
    other = tmp_path / "unrelated"
    other.write_bytes(DATA)
    original.symlink_to(other)
    with pytest.raises(ValueError, match="path"):
        cp.store_checkpoint(
            exports, cdn, tmp_path, tmp_path, KEY, cp.capture_pointer(cdn), lambda _a, _p: 0
        )
    original.unlink()
    original.write_bytes(DATA[:-1])
    with pytest.raises(ValueError, match="digest"):
        cp.store_checkpoint(
            exports, cdn, tmp_path, tmp_path, KEY, cp.capture_pointer(cdn), lambda _a, _p: 0
        )
    assert not exports.objects


def test_sdk_models_for_create_and_readback(tmp_path: Path) -> None:
    """Botocore validates real operation and parameter shapes without opening a socket."""
    from contextlib import closing
    from io import BytesIO

    from botocore.response import StreamingBody  # pyright: ignore[reportMissingTypeStubs]
    from botocore.stub import ANY, Stubber  # pyright: ignore[reportMissingTypeStubs]
    from worker.r2 import bucket_client

    archive = tmp_path / KEY
    archive.parent.mkdir(parents=True)
    archive.write_bytes(DATA)
    receipt = json.dumps(
        {"archive": KEY, "origin_pointer": None, "size": len(DATA), "v": 1},
        sort_keys=True,
        separators=(",", ":"),
    ).encode()
    checkpoint_key = "p1/checkpoints/" + hashlib.sha256(receipt).hexdigest() + ".json"
    with (
        closing(bucket_client("a" * 32, "fixture-id", "fixture-secret")) as reader,
        closing(bucket_client("a" * 32, "fixture-exports-id", "fixture-secret")) as writer,
        cast(Any, Stubber(reader)) as origin,
        cast(Any, Stubber(writer)) as objects,
    ):
        for _ in range(2):
            origin.add_client_error(
                "get_object",
                "NoSuchKey",
                http_status_code=404,
                expected_params={"Bucket": "globalens-cdn", "Key": "now.json"},
            )
        for key, body, content_type in (
            (KEY, DATA, "application/octet-stream"),
            (checkpoint_key, receipt, "application/json"),
        ):
            target = {"Bucket": "globalens-exports", "Key": key}
            objects.add_response(
                "put_object",
                {},
                target
                | {
                    "Body": ANY,
                    "ContentLength": len(body),
                    "ContentType": content_type,
                    "IfNoneMatch": "*",
                    "CacheControl": "private, no-store",
                },
            )
            objects.add_response(
                "get_object",
                {"Body": StreamingBody(BytesIO(body), len(body)), "ContentLength": len(body)},
                target,
            )
        captured = cp.capture_pointer(reader)
        assert (
            cp.store_checkpoint(writer, reader, tmp_path, tmp_path, KEY, captured, lambda _a, _p: 0)
            == checkpoint_key
        )
        origin.assert_no_pending_responses()
        objects.assert_no_pending_responses()


def test_old_receipt_cannot_restore_against_a_different_or_unreachable_origin(
    tmp_path: Path,
) -> None:
    exports, cdn = Bucket("globalens-exports"), Bucket("globalens-cdn")
    path = tmp_path / KEY
    path.parent.mkdir(parents=True)
    path.write_bytes(DATA)
    receipt = cp.store_checkpoint(
        exports, cdn, tmp_path, tmp_path, KEY, cp.capture_pointer(cdn), lambda _a, _p: 0
    )
    cdn.objects["now.json"] = NOW
    with (
        pytest.raises(ValueError, match="changed"),
        cp.restore_inputs(exports, cdn, tmp_path, receipt),
    ):
        pytest.fail("stale checkpoint was eligible")
    cdn.error = failure("AccessDenied", 403)
    with pytest.raises(ClientError), cp.restore_inputs(exports, cdn, tmp_path, receipt):
        pytest.fail("unreachable origin was treated as empty")
    assert list(tmp_path.iterdir()) == [tmp_path / "p1"]
