"""Send the same signed S3 requests to both loopback replay origins."""

import importlib
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from typing import Any

import pytest
from botocore.config import Config  # pyright: ignore[reportMissingTypeStubs]
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from botocore.session import Session  # pyright: ignore[reportMissingTypeStubs]
from worker.store import FolderStore

ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize("fixture", ["node", "capacity"])
def test_signed_pointer_replacement_requires_the_observed_version(
    fixture: str, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(sys, "path", [str(ROOT), str(ROOT / "bench/capacity"), *sys.path])
    if fixture == "node":
        origin = importlib.import_module("deploy.tests.docker.node_fixture")
        monkeypatch.setattr(origin, "objects", {})
        handler, access_id = origin.Fixture, "cdn"
    else:
        origin = importlib.import_module("storage_server")
        monkeypatch.setattr(origin, "STORE", FolderStore(tmp_path / "store"))
        monkeypatch.setattr(origin, "TRACE", tmp_path / "transfers.jsonl")
        handler, access_id = origin.Storage, "bench-publish-cdn"
    monkeypatch.setattr(origin, "REQUIRE_POINTER_CONDITION", True)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        host = f"127.0.0.1:{server.server_port}"
        if fixture == "node":
            monkeypatch.setattr(origin, "R2", host)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        session: Any = Session()
        client = session.create_client(
            "s3",
            endpoint_url=f"http://{host}",
            region_name="auto",
            aws_access_key_id=access_id,
            aws_secret_access_key="fixture",
            config=Config(signature_version="s3v4", request_checksum_calculation="when_required"),
        )
        target = {"Bucket": "globalens-cdn", "Key": "now.json"}
        try:
            with pytest.raises(ClientError, match="PreconditionFailed"):
                client.put_object(**target, Body=b"unguarded")
            client.put_object(**target, Body=b"first", IfNoneMatch="*")
            first = client.get_object(**target)
            with first["Body"] as body:
                assert body.read() == b"first"
            with pytest.raises(ClientError, match="PreconditionFailed"):
                client.put_object(**target, Body=b"duplicate", IfNoneMatch="*")
            client.put_object(**target, Body=b"second", IfMatch=first["ETag"])
            with pytest.raises(ClientError, match="PreconditionFailed"):
                client.put_object(**target, Body=b"late", IfMatch=first["ETag"])
            second = client.get_object(**target)
            assert second["ETag"] != first["ETag"]
            with second["Body"] as body:
                assert body.read() == b"second"
        finally:
            client.close()
            server.shutdown()
            thread.join()
