"""Bucket-scoped, loopback-only S3 transport for the PostgreSQL publisher tests."""

import hashlib
from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from typing import Any
from urllib.parse import unquote

from botocore.config import Config  # pyright: ignore[reportMissingTypeStubs]
from botocore.session import Session  # pyright: ignore[reportMissingTypeStubs]
from worker.store import MemoryStore, ObjectStore


@dataclass
class Capture:
    store: ObjectStore
    puts: list[tuple[str, int]] = field(default_factory=list[tuple[str, int]])
    conditions: list[tuple[str | None, str | None]] = field(
        default_factory=list[tuple[str | None, str | None]]
    )
    lose_pointer_reply: bool = False


def tag(body: bytes) -> str:
    # Deliberately opaque. The writer must pass the native version back unchanged.
    return '"' + hashlib.sha256(body).hexdigest()[:16] + '-v1"'


def key(path: str) -> str:
    assert path.startswith("/globalens-")
    return unquote(path.removeprefix("/globalens-"))


@contextmanager
def signed_bucket(objects: ObjectStore | None = None) -> Generator[tuple[Capture, Any]]:
    state = Capture(store=MemoryStore() if objects is None else objects)
    lock = Lock()

    class Bucket(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        disable_nagle_algorithm = True

        def log_message(self, format: str, *args: object) -> None:
            pass

        def reply(self, status: int, body: bytes = b"", *, etag: str | None = None) -> None:
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            if etag is not None:
                self.send_header("ETag", etag)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def do_PUT(self) -> None:
            assert self.headers.get("Authorization", "").startswith("AWS4-HMAC-SHA256 ")
            contents = self.rfile.read(int(self.headers["Content-Length"]))
            create = self.headers.get("If-None-Match")
            match = self.headers.get("If-Match")
            path = key(self.path)
            with lock:
                if path == "cdn/now.json":
                    state.conditions.append((create, match))
                    signed = (
                        self.headers["Authorization"]
                        .split("SignedHeaders=")[1]
                        .split(",")[0]
                        .split(";")
                    )
                    assert ("if-none-match" if create else "if-match") in signed
                existing = state.store.get(key(self.path))
                if (create == "*" and existing is not None) or (
                    match is not None and (existing is None or match != tag(existing))
                ):
                    state.puts.append((path, 412))
                    self.reply(412, b"<Error><Code>PreconditionFailed</Code></Error>")
                    return
                state.store.put(path, contents)
                if path == "cdn/now.json" and state.lose_pointer_reply:
                    state.lose_pointer_reply = False
                    state.puts.append((path, 500))
                    self.reply(500, b"<Error><Code>InternalError</Code></Error>")
                    return
                state.puts.append((path, 200))
            self.reply(200)

        def do_GET(self) -> None:
            with lock:
                existing = state.store.get(key(self.path))
            if existing is not None:
                self.reply(200, existing, etag=tag(existing))
            else:
                self.reply(404, b"<Error><Code>NoSuchKey</Code></Error>")

        def do_HEAD(self) -> None:
            self.reply(200 if state.store.exists(key(self.path)) else 404)

    with ThreadingHTTPServer(("127.0.0.1", 0), Bucket) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        session: Any = Session()
        client = session.create_client(
            "s3",
            endpoint_url=f"http://127.0.0.1:{server.server_port}",
            aws_access_key_id="fixture-id",
            aws_secret_access_key="fixture-secret",
            region_name="auto",
            config=Config(
                signature_version="s3v4",
                request_checksum_calculation="when_required",
                retries={"mode": "standard", "total_max_attempts": 3},
            ),
        )
        try:
            yield state, client
        finally:
            client.close()
            server.shutdown()
            thread.join()
