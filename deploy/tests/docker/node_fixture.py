"""HTTPS fixtures for the isolated node test. Docker DNS routes both providers here."""

import hashlib
import io
import re
import ssl
import zipfile
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import unquote, urlsplit

import report_fixture  # pyright: ignore[reportMissingImports]

FOLDER = Path("/fixture")
R2 = "0" * 32 + ".r2.cloudflarestorage.com"
objects: dict[str, bytes] = {}
feeds: dict[str, bytes] = {}
lock = Lock()
pings = 0


def prepare_feeds() -> None:
    now = datetime.now(UTC)
    stamp = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0).strftime(
        "%Y%m%d%H%M%S"
    )
    for suffix, listing, sample in (
        ("", "lastupdate.txt", "01_english_basic.tsv"),
        (".translation", "lastupdate-translation.txt", "02_translated_entities.tsv"),
    ):
        name = stamp + suffix + ".gkg.csv"
        path = "/gdeltv2/" + name + ".zip"
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
            rows = (Path("/golden") / sample).read_bytes()
            # The golden GKG record IDs and dates belong to the synthetic fixture's original stamp.
            rows = re.sub(
                rb"(?m)^(\d{14})(-\d+\t)\d{14}\t",
                lambda m: stamp.encode() + m[2] + stamp.encode() + b"\t",
                rows,
            )
            archive.writestr(name, rows)
        data = out.getvalue()
        feeds[path] = data
        md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
        feeds["/gdeltv2/" + listing] = (
            f"{len(data)} {md5} https://data.gdeltproject.org{path}\n".encode()
        )


class Fixture(BaseHTTPRequestHandler):
    # Botocore waits for HTTP 100 Continue before sending the signed PUT body.
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        pass

    def reply(self, code: int, body: bytes = b"") -> None:
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def handle_object(self) -> None:
        path = unquote(urlsplit(self.path).path)
        bucket = path.split("/", 2)[1]
        auth = self.headers.get("Authorization", "")
        match = re.match(r"AWS4-HMAC-SHA256 Credential=([a-z_]+)/", auth)
        role = match[1] if match else ""
        if role == "report":
            report_fixture.handle(self)
            return
        allowed = {
            "globalens-raw": {"raw"},
            "globalens-lake": {"lake_write"}
            if self.command == "PUT"
            else {"lake_write", "lake_read"},
            "globalens-cdn": {"cdn"},
        }
        if role not in allowed.get(bucket, set()):
            self.reply(403)
            return
        if self.command == "PUT":
            value = self.rfile.read(int(self.headers["Content-Length"]))
            with lock:
                if self.headers.get("If-None-Match") == "*" and path in objects:
                    self.reply(412, b"<Error><Code>PreconditionFailed</Code></Error>")
                    return
                objects[path] = value
            self.reply(200)
        else:
            value = objects.get(path)
            if value is None:
                self.reply(404, b"<Error><Code>NoSuchKey</Code></Error>")
            else:
                self.reply(200, value)

    def do_GET(self) -> None:
        global pings
        host = self.headers.get("Host")
        if host == R2:
            self.handle_object()
        elif host == "data.gdeltproject.org" and self.path in feeds:
            self.reply(200, feeds[self.path])
        elif host == "public.test":
            if self.path == "/ping":
                with lock:
                    pings += 1
                self.reply(200)
            elif self.path == "/ping-count":
                self.reply(200, str(pings).encode())
            elif self.path == "/stale":
                self.reply(200, b'{"seq":3,"epoch":1}')
            elif "/globalens-cdn" + self.path in report_fixture.objects:
                self.reply(200, report_fixture.objects["/globalens-cdn" + self.path][0])
            elif "/globalens-cdn" + unquote(urlsplit(self.path).path) in objects:
                self.reply(200, objects["/globalens-cdn" + unquote(urlsplit(self.path).path)])
            else:
                self.reply(404)
        else:
            self.reply(404)

    def do_POST(self) -> None:
        if self.headers.get("Host") == "api.cloudflare.com":
            report_fixture.analytics(self)
        else:
            self.reply(404)

    def do_HEAD(self) -> None:
        self.handle_object()

    def do_PUT(self) -> None:
        self.handle_object()


if __name__ == "__main__":
    prepare_feeds()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(FOLDER / "cert.pem", FOLDER / "key.pem")
    with ThreadingHTTPServer(("0.0.0.0", 443), Fixture) as server:
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        server.serve_forever()
