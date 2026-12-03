"""Minimal HTTPS object store for the isolated capacity network; logs no object names or data."""

import json
import os
import re
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

from s3_conditions import can_replace_pointer, pointer_etag
from transfer import SCOPES
from worker.store import FolderStore

STORE = FolderStore(Path("/data/store"))
REQUIRE_POINTER_CONDITION = os.environ.get("GL_TEST_REQUIRE_POINTER_CAS") == "1"
TRACE = Path("/state/transfers.jsonl")
WRITE_LOCK = threading.Lock()
SIGNER = re.compile(r"^AWS4-HMAC-SHA256 Credential=bench-(work|publish)-(raw|lake|cdn)/")


class Storage(BaseHTTPRequestHandler):
    disable_nagle_algorithm = True
    protocol_version = "HTTP/1.1"  # botocore waits for 100 Continue before sending a TLS PUT

    def log_message(self, format: str, *args: object) -> None:
        pass

    def handle_object(self) -> None:
        uri = unquote(urlparse(self.path).path)
        physical, _, key = uri.removeprefix("/").partition("/")
        bucket = physical.removeprefix("globalens-")
        signer = SIGNER.match(self.headers.get("Authorization", ""))
        if (
            not signer
            or physical != f"globalens-{bucket}"
            or bucket != signer[2]
            or bucket not in SCOPES[signer[1]]
        ):
            self.send_error(403)
            return
        key = f"{bucket}/{key}"
        pointer = key == "cdn/now.json"
        etag = None
        method = self.command
        status = 200
        body = b""
        count = 0
        # All objects have a known length: the production adapter sends a bytes body in one PUT.
        if method == "PUT":
            if self.headers.get("Transfer-Encoding") or "Content-Length" not in self.headers:
                self.send_error(411)
                return
            data = self.rfile.read(int(self.headers["Content-Length"]))
            count = len(data)
            with WRITE_LOCK:
                create = self.headers.get("If-None-Match")
                if pointer:
                    allowed = can_replace_pointer(
                        STORE.get(key),
                        self.headers.get("If-Match"),
                        create,
                        require_condition=REQUIRE_POINTER_CONDITION,
                    )
                else:
                    allowed = create != "*" or not STORE.exists(key)
                if not allowed:
                    status, body = 412, b"<Error><Code>PreconditionFailed</Code></Error>"
                else:
                    STORE.put(key, data)
        elif method == "HEAD":
            status = 200 if STORE.exists(key) else 404
        else:
            data = STORE.get(key)
            if data is None:
                status, body = 404, b"<Error><Code>NoSuchKey</Code></Error>"
            else:
                body, count = data, len(data)
                if pointer:
                    etag = pointer_etag(data)
        with WRITE_LOCK, TRACE.open("a") as log:
            print(json.dumps([signer[1], bucket, method, status, count]), file=log)
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        if etag is not None:
            self.send_header("ETag", etag)
        self.end_headers()
        if body and method != "HEAD":
            self.wfile.write(body)

    do_GET = do_HEAD = do_PUT = handle_object


if __name__ == "__main__":
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain("/tls/cert.pem", "/tls/key.pem")
    with ThreadingHTTPServer(("0.0.0.0", 443), Storage) as server:
        server.socket = context.wrap_socket(server.socket, server_side=True)
        Path("/state/storage-ready").touch()
        server.serve_forever()
