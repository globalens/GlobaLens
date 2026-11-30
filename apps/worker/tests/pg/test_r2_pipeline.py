"""Run both synthetic feeds through the worker and publisher on a loopback S3 transport."""

import hashlib
from collections.abc import Callable, Generator
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from typing import Any

import psycopg
from botocore.config import Config  # pyright: ignore[reportMissingTypeStubs]
from botocore.session import Session  # pyright: ignore[reportMissingTypeStubs]
from gdelt import Stream
from worker import dataplane, stamps
from worker.ledger import fence, publish, tier1
from worker.r2 import R2Store


def finish[T](steps: Generator[Any, None, T]) -> T:
    while True:
        try:
            next(steps)
        except StopIteration as done:
            return done.value


def test_published_pointer_reaches_both_streams_over_bucket_scoped_http(
    conn: psycopg.Connection[Any],
    gkg_file: Callable[..., bytes],
    zipped: Callable[[bytes], bytes],
) -> None:
    objects: dict[str, bytes] = {}
    puts: list[str] = []

    pointer_path = "/globalens-cdn/now.json"
    conditions: list[tuple[str | None, str | None]] = []
    lock = Lock()

    def tag(body: bytes) -> str:
        # Opaque on purpose. Only the origin knows how its version validators are made.
        return '"' + hashlib.sha256(body).hexdigest()[:16] + '-v1"'

    class Bucket(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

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
            with lock:
                if self.path == pointer_path:
                    conditions.append((create, match))
                    signed = (
                        self.headers["Authorization"]
                        .split("SignedHeaders=")[1]
                        .split(",")[0]
                        .split(";")
                    )
                    assert ("if-none-match" if create else "if-match") in signed
                existing = objects.get(self.path)
                if (create == "*" and existing is not None) or (
                    match is not None and (existing is None or match != tag(existing))
                ):
                    self.reply(412, b"<Error><Code>PreconditionFailed</Code></Error>")
                    return
                objects[self.path] = contents
                puts.append(self.path)
            self.reply(200)

        def do_GET(self) -> None:
            with lock:
                existing = objects.get(self.path)
            if existing is not None:
                self.reply(200, existing, etag=tag(existing))
            else:
                self.reply(404, b"<Error><Code>NoSuchKey</Code></Error>")

        def do_HEAD(self) -> None:
            self.reply(200 if self.path in objects else 404)

    files: dict[str, bytes] = {}
    stamp = datetime(2026, 11, 14, 14, tzinfo=UTC)
    now = stamp + timedelta(minutes=8)
    for stream in Stream:
        url = stamps.file_url(stream, stamp)
        data = zipped(gkg_file(stream, stamp, 12))
        files[url] = data
        md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
        fence.enlist(conn, [fence.Listing(stream, stamp, url, len(data), md5)], now=stamp)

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
            config=Config(signature_version="s3v4", request_checksum_calculation="when_required"),
        )
        try:
            worker = R2Store({"raw": client, "lake": client})
            for _ in Stream:
                assert (
                    finish(tier1.walk(conn, worker, files.__getitem__, clock=lambda: now))
                    is tier1.Outcome.LOADED
                )
            public = R2Store({"lake": client, "cdn": client})
            plane = dataplane.DataPlane(dataplane.lake_reader(public.get))
            result = finish(publish.run_pass(conn, public, plane, clock=lambda: now))
            assert result.outcome is publish.Outcome.PUBLISHED
            assert puts[-1] == pointer_path
            first = public.read_pointer()
            assert first is not None and first.etag == tag(objects[pointer_path])
            assert conditions == [("*", None)]
            snapshot = dataplane.cold_start(public.get)
            assert snapshot.now.seq == result.seq
            assert snapshot.intervals == {(stream, stamp) for stream in Stream}
            cut = now + timedelta(hours=2)
            second = finish(publish.run_pass(conn, public, plane, clock=lambda: cut))
            assert (
                second.outcome is publish.Outcome.PUBLISHED
                and second.seq is not None
                and result.seq is not None
                and second.seq > result.seq
            )
            assert not public.put_pointer_if(first.data, first.etag).applied
            assert conditions == [("*", None), (None, first.etag), (None, first.etag)]
            latest = dataplane.cold_start(public.get)
            assert latest.now.seq == second.seq
            assert latest.intervals == snapshot.intervals
            assert {p.split("/")[1] for p in puts} == {
                "globalens-raw",
                "globalens-lake",
                "globalens-cdn",
            }
        finally:
            client.close()
            server.shutdown()
            thread.join()
