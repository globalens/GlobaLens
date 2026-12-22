"""Everything around the rehearsal's server, behind one certificate: GitHub, the image registry,
GDELT, R2, the public site's files and the monitor. test_rehearsal.py starts it in a container
whose network aliases are those hosts' names.

GDELT, R2 and the public files are the ones of the stack's own test (deploy/tests/docker). New
here: a read-only Git server and a read-only registry over files that the test wrote, the check of
the reports' credential, an `offline` switch that takes GitHub and the registry away, and a `lost`
switch that takes away what a ledger is rebuilt from: the backups and the journal.
"""

import base64
import hashlib
import hmac
import json
import os
import shutil
import ssl
import subprocess
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from deploy.tests.docker import node_fixture, report_fixture

FOLDER = Path("/fixture")
OFFLINE = Path("/run/offline")
LOST = Path("/run/lost")


def valid_session(token: str) -> bool:
    """A credential signed the way R2 documents, for the two reports only, and not expired. If it
    is, leave it where report_fixture looks for the key to check the request's signature with."""
    parent = json.loads((FOLDER / "bundle.json").read_text())["secrets"]
    jwt = base64.b64decode(token).decode().removeprefix("jwt/")
    text, _, signature = jwt.rpartition(".")
    key = parent["r2_cdn_secret_access_key"].encode()
    if not hmac.compare_digest(
        base64.urlsafe_b64decode(signature + "="), hmac.digest(key, text.encode(), "sha256")
    ):
        return False
    claims = json.loads(base64.urlsafe_b64decode(text.split(".")[1] + "=="))
    if not (
        claims["iss"] == parent["r2_cdn_access_key_id"]
        and claims["aud"] == node_fixture.R2
        and claims["bucket"] == "globalens-cdn"
        and claims["paths"] == {"prefixPaths": [], "objectPaths": ["cost.json", "stats.json"]}
        and claims["iat"] <= time.time() < claims["exp"]
    ):
        return False
    session = {
        "accessKeyId": claims["iss"],
        "secretAccessKey": hashlib.sha256(jwt.encode()).hexdigest(),
        "sessionToken": token,
    }
    (FOLDER / "report-signer.json").write_text(json.dumps(session))
    return True


class World(node_fixture.Fixture):
    def handle_object(self) -> None:
        sources = ("/globalens-exports", "/globalens-cdn/journal/")
        if self.command == "GET" and LOST.exists() and self.path.startswith(sources):
            self.reply(403, b"<Error><Code>AccessDenied</Code></Error>")
            return
        token = self.headers.get("X-Amz-Security-Token")
        if token is None:
            super().handle_object()
        elif valid_session(token):
            report_fixture.handle(self)
        else:
            self.reply(403)

    def git(self) -> None:
        """The real server side of `git fetch`, over the bare repository the test commits to."""
        url = urlsplit(self.path)
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        done = subprocess.run(
            ["git", "http-backend"],
            input=body,
            stdout=subprocess.PIPE,
            check=True,
            env={
                "PATH": os.environ["PATH"],
                "GIT_PROJECT_ROOT": str(FOLDER / "git"),
                "GIT_HTTP_EXPORT_ALL": "1",
                "GIT_CONFIG_COUNT": "1",
                "GIT_CONFIG_KEY_0": "safe.directory",
                "GIT_CONFIG_VALUE_0": "*",
                "GIT_PROTOCOL": self.headers.get("Git-Protocol", ""),
                "REQUEST_METHOD": self.command,
                "PATH_INFO": url.path,
                "QUERY_STRING": url.query,
                "CONTENT_TYPE": self.headers.get("Content-Type", ""),
                "CONTENT_LENGTH": str(len(body)),
                "HTTP_CONTENT_ENCODING": self.headers.get("Content-Encoding", ""),
            },
        )
        head, _, payload = done.stdout.partition(b"\r\n\r\n")
        headers = dict(line.split(": ", 1) for line in head.decode().split("\r\n"))
        self.send_response(int(headers.pop("Status", "200").split()[0]))
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def registry(self) -> None:
        """Pull by digest from an OCI layout: https://github.com/opencontainers/distribution-spec"""
        if self.path == "/v2/":
            self.reply(200, b"{}")
            return
        _, _, digest = self.path.rpartition("/sha256:")
        blob = FOLDER / "registry/blobs/sha256" / digest
        if not (digest.isalnum() and blob.is_file()):
            self.reply(404)
            return
        kind = "application/octet-stream"
        if "/manifests/" in self.path:
            kind = json.loads(blob.read_bytes()).get(
                "mediaType", "application/vnd.oci.image.manifest.v1+json"
            )
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(blob.stat().st_size))
        self.send_header("Docker-Content-Digest", f"sha256:{digest}")
        self.end_headers()
        if self.command != "HEAD":
            with blob.open("rb") as data:
                shutil.copyfileobj(data, self.wfile)

    def ours(self) -> bool:
        """Answer for the hosts that the stack's fixture does not know."""
        host = self.headers.get("Host")
        if host not in ("github.com", "ghcr.io"):
            return False
        if OFFLINE.exists():
            self.close_connection = True  # the body, if there is one, is not read
            self.reply(503)
        elif host == "github.com":
            self.git()
        else:
            self.registry()
        return True

    def do_GET(self) -> None:
        if self.headers.get("Host") == "public.test" and self.path == "/bundle.json":
            self.reply(200, (FOLDER / "bundle.json").read_bytes())
        elif self.headers.get("Host") == "public.test" and self.path == "/every-object":
            with node_fixture.lock:
                held = {k: hashlib.sha256(v).hexdigest() for k, v in node_fixture.objects.items()}
            self.reply(200, json.dumps(held).encode())
        elif not self.ours():
            super().do_GET()

    def do_HEAD(self) -> None:
        if not self.ours():
            super().do_HEAD()

    def do_POST(self) -> None:
        if self.headers.get("Host") == "monitor.test":
            text = self.rfile.read(int(self.headers["Content-Length"])).decode()
            print(json.dumps([self.path, text]), flush=True)  # the test reads the container's log
            self.reply(200)
        elif not self.ours():
            super().do_POST()


if __name__ == "__main__":
    node_fixture.prepare_feeds()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(FOLDER / "cert.pem", FOLDER / "key.pem")
    with ThreadingHTTPServer(("0.0.0.0", 443), World) as server:
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        server.serve_forever()
