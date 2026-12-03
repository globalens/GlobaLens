"""Exercise the real S3 client's operation models with an offline stub."""

from collections.abc import Generator
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from typing import Any

import pytest
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from botocore.response import StreamingBody  # pyright: ignore[reportMissingTypeStubs]
from botocore.stub import Stubber  # pyright: ignore[reportMissingTypeStubs]
from worker.r2 import R2Store, bucket_client, role_store
from worker.store import LoggingStore, PointerWriteError


@contextmanager
def bucket(name: str) -> Generator[tuple[R2Store, Any]]:
    client = bucket_client("0" * 32, "fixture-id", "fixture-secret")
    with Stubber(client) as stub:
        yield R2Store({name: client}), stub
        stub.assert_no_pending_responses()


@pytest.mark.parametrize("logged", [False, True], ids=["direct", "logged"])
def test_generic_pointer_put_never_reaches_s3(tmp_path: Path, logged: bool) -> None:
    log = tmp_path / "writes.jsonl"
    with bucket("cdn") as (remote, _):
        store = LoggingStore(remote, log) if logged else remote
        with pytest.raises(ValueError, match="put_pointer_if"):
            store.put("cdn/now.json", b"pointer")
    assert not log.exists()


def test_mutable_objects_and_content_addressed_shards_have_different_cache_policies() -> None:
    with bucket("cdn") as (store, stub):
        stub.add_response(
            "put_object",
            {},
            {
                "Bucket": "globalens-cdn",
                "Key": "stats.json",
                "Body": b"report",
                "ContentType": "application/json",
                "CacheControl": "public, max-age=15, s-maxage=15",
            },
        )
        store.put("cdn/stats.json", b"report")
        stub.add_response(
            "put_object",
            {},
            {
                "Bucket": "globalens-cdn",
                "Key": "live/shards/a.arrow",
                "Body": b"ipc",
                "ContentType": "application/octet-stream",
                "CacheControl": "public, max-age=172800, immutable",
                "IfNoneMatch": "*",
            },
        )
        store.put("cdn/live/shards/a.arrow", b"ipc")


@pytest.mark.parametrize(
    ("code", "status"), [("PreconditionFailed", 412), ("ObjectLockedByBucketPolicy", 409)]
)
def test_repeated_immutable_writes_verify_the_existing_bytes(code: str, status: int) -> None:
    with bucket("lake") as (store, stub):
        for existing in (b"abc", b"bad"):
            stub.add_client_error("put_object", service_error_code=code, http_status_code=status)
            stub.add_response(
                "get_object",
                {"Body": StreamingBody(BytesIO(existing), len(existing))},
                {"Bucket": "globalens-lake", "Key": "facts/a.parquet"},
            )
            if existing == b"abc":
                store.put("lake/facts/a.parquet", b"abc")
            else:
                with pytest.raises(ValueError, match="different bytes"):
                    store.put("lake/facts/a.parquet", b"abc")


def test_reads_distinguish_absence_from_permissions_or_missing_bucket() -> None:
    with bucket("raw") as (store, stub):
        params = {"Bucket": "globalens-raw", "Key": "gdelt/a.zip"}
        stub.add_client_error("head_object", "404", http_status_code=404, expected_params=params)
        assert not store.exists("raw/gdelt/a.zip")
        stub.add_client_error(
            "get_object", "NoSuchKey", http_status_code=404, expected_params=params
        )
        assert store.get("raw/gdelt/a.zip") is None
        for code, status in (("AccessDenied", 403), ("NoSuchBucket", 404), ("SlowDown", 503)):
            stub.add_client_error(
                "get_object", code, http_status_code=status, expected_params=params
            )
            with pytest.raises(ClientError):
                store.get("raw/gdelt/a.zip")


def test_get_closes_the_stream_and_head_reads_no_body() -> None:
    with bucket("lake") as (store, stub):
        params = {"Bucket": "globalens-lake", "Key": "display/a.parquet"}
        body = BytesIO(b"fixture")
        stub.add_response("get_object", {"Body": StreamingBody(body, 7)}, params)
        assert store.get("lake/display/a.parquet") == b"fixture"
        assert body.closed
        stub.add_response("head_object", {}, params)
        assert store.exists("lake/display/a.parquet")


@pytest.mark.parametrize(
    "key",
    [
        "cdn",
        "raw//x",
        "lake/../file",
        "cdn/./secret",
        "https://bad.example",
        "exports/archive",
        "raw/gdelt/test.zip",
    ],
)
def test_invalid_or_unmounted_bucket_is_rejected_before_io(key: str) -> None:
    with bucket("cdn") as (store, _), pytest.raises(ValueError):
        store.exists(key)


def test_roles_load_only_mounted_credentials(tmp_path: Path) -> None:
    for name in ("lake", "cdn"):
        (tmp_path / f"r2_{name}_access_key_id").write_text("fixture-id\n")
        (tmp_path / f"r2_{name}_secret_access_key").write_text("fixture-secret\n")
    publisher = role_store("publish", "a" * 32, tmp_path)
    with pytest.raises(ValueError, match="bucket"):
        publisher.get("raw/gdelt/a.zip")
    with pytest.raises(ValueError, match="credential"):
        role_store("work", "a" * 32, tmp_path)
    with pytest.raises(ValueError, match="account ID"):
        role_store("publish", "https://untrusted.example", tmp_path)


def test_cli_selects_one_backend_and_preserves_folder_logging(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from worker.__main__ import configured_store

    monkeypatch.delenv("GL_R2_ACCOUNT_ID", raising=False)
    monkeypatch.delenv("GL_STORE_DIR", raising=False)
    with pytest.raises(ValueError, match="exactly one"):
        configured_store("work")
    monkeypatch.setenv("GL_STORE_DIR", str(tmp_path / "objects"))
    monkeypatch.setenv("GL_WRITE_LOG", str(tmp_path / "writes.jsonl"))
    configured_store("work").put("lake/facts/unit.parquet", b"synthetic")
    assert (tmp_path / "objects/lake/facts/unit.parquet").read_bytes() == b"synthetic"
    assert "unit.parquet" in (tmp_path / "writes.jsonl").read_text()
    monkeypatch.setenv("GL_R2_ACCOUNT_ID", "a" * 32)
    with pytest.raises(ValueError, match="exactly one"):
        configured_store("work")
    monkeypatch.delenv("GL_STORE_DIR")
    monkeypatch.setenv("GL_R2_SECRETS_DIR", str(tmp_path / "empty"))
    with pytest.raises(ValueError, match="credential"):
        configured_store("publish")


def test_private_ping_file_is_read_only_for_the_publisher(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from worker.__main__ import healthcheck_url

    monkeypatch.delenv("GL_HEALTHCHECK_URL", raising=False)
    path = tmp_path / "ping"
    monkeypatch.setenv("GL_HEALTHCHECK_URL_FILE", str(path))
    with pytest.raises(ValueError, match="unreadable"):
        healthcheck_url()
    path.write_text("https://health.example/test-only\n")
    assert healthcheck_url() == "https://health.example/test-only"
    path.write_text("invalid-private-fixture-value")
    with pytest.raises(ValueError, match="^invalid Healthchecks URL file$"):
        healthcheck_url()
    monkeypatch.setenv("GL_HEALTHCHECK_URL", "https://health.example/old")
    with pytest.raises(ValueError, match="configure only one"):
        healthcheck_url()


def test_pointer_reads_return_the_native_opaque_etag_with_the_body() -> None:
    with bucket("cdn") as (store, stub):
        params = {"Bucket": "globalens-cdn", "Key": "now.json"}
        stub.add_client_error(
            "get_object", "NoSuchKey", http_status_code=404, expected_params=params
        )
        assert store.read_pointer() is None
        opaque = '"opaque-multipart-14"'
        for validator in (opaque, 'W/"weak"', "unquoted", None):
            body = BytesIO(b"previous")
            response: dict[str, Any] = {"Body": StreamingBody(body, 8)}
            if validator is not None:
                response["ETag"] = validator
            stub.add_response("get_object", response, params)
            if validator == opaque:
                version = store.read_pointer()
                assert version and version.data == b"previous" and version.etag == opaque
            else:
                with pytest.raises(ValueError, match="ETag"):
                    store.read_pointer()
            assert body.closed
        stub.add_client_error(
            "get_object", "NoSuchBucket", http_status_code=404, expected_params=params
        )
        with pytest.raises(ClientError):
            store.read_pointer()


def test_only_a_real_pointer_precondition_failure_allows_reobservation() -> None:
    with bucket("cdn") as (store, stub):
        params = {
            "Bucket": "globalens-cdn",
            "Key": "now.json",
            "Body": b"x",
            "ContentType": "application/json",
            "CacheControl": "public, max-age=15, s-maxage=15",
        }
        stub.add_response(
            "put_object", {"ResponseMetadata": {"RetryAttempts": 2}}, {**params, "IfNoneMatch": "*"}
        )
        created = store.put_pointer_if(b"x", None)
        assert created.applied and created.attempts == 3
        opaque = '"opaque-multipart-14"'
        match = {**params, "IfMatch": opaque}
        stub.add_client_error(
            "put_object",
            "PreconditionFailed",
            http_status_code=412,
            expected_params=match,
            response_meta={"RetryAttempts": 1},
        )
        refused = store.put_pointer_if(b"x", opaque)
        assert not refused.applied and refused.attempts == 2
        for code, status in (
            ("ObjectLockedByBucketPolicy", 409),
            ("AccessDenied", 403),
            ("SlowDown", 503),
        ):
            stub.add_client_error(
                "put_object", code, http_status_code=status, expected_params=match
            )
            with pytest.raises(PointerWriteError, match=code) as caught:
                store.put_pointer_if(b"x", opaque)
            assert caught.value.attempts == 1 and isinstance(caught.value.__cause__, ClientError)


@pytest.mark.parametrize("etag", ["*", 'W/"weak"', '"a", "b"', "bad", '"a\tb"'])
def test_invalid_pointer_precondition_never_reaches_the_client(etag: str) -> None:
    with bucket("cdn") as (store, _), pytest.raises(ValueError, match="ETag"):
        store.put_pointer_if(b"new", etag)
