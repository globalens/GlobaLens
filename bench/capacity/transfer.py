"""Private, temporary TLS and role identities, and metadata-only transfer receipts."""

import json
import secrets
import subprocess
from pathlib import Path

ACCOUNT = "0" * 32
HOST = f"{ACCOUNT}.r2.cloudflarestorage.com"
SCOPES = {"work": ("raw", "lake"), "publish": ("lake", "cdn")}


def prepare(root: Path) -> dict[str, str]:
    tls = root / "tls"
    tls.mkdir()
    cert, key = tls / "cert.pem", tls / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-subj",
            f"/CN={HOST}",
            "-addext",
            f"subjectAltName=DNS:{HOST}",
        ],
        check=True,
        capture_output=True,
    )
    key.chmod(0o444)  # only the fixture server mounts this file; the temp root is mode 0700
    for role, buckets in SCOPES.items():
        scoped = root / role
        scoped.mkdir()
        for bucket in buckets:
            for field, value in (
                ("access_key_id", f"bench-{role}-{bucket}"),
                ("secret_access_key", secrets.token_hex(24)),
            ):
                path = scoped / f"r2_{bucket}_{field}"
                path.write_text(value, encoding="ascii")
                path.chmod(0o444)
    return {"CAPACITY_TRANSFER": str(root), "CAPACITY_R2_HOST": HOST, "GL_R2_ACCOUNT_ID": ACCOUNT}


def summarize(path: Path) -> dict[str, dict[str, int]]:
    summary: dict[str, dict[str, int]] = {}
    for line in path.read_text().splitlines():
        role, bucket, method, status, n = json.loads(line)
        if bucket not in SCOPES.get(role, ()) or method not in ("GET", "HEAD", "PUT"):
            raise ValueError("unexpected transfer scope or method")
        if status not in (200, 404, 412):
            raise ValueError(f"unhandled {method} response {status}")
        details = summary.setdefault(
            f"{role}.{bucket}.{method}.{status}", {"requests": 0, "bytes": 0}
        )
        details["requests"] += 1
        details["bytes"] += n
    for required in (
        "work.raw.PUT.200",
        "work.lake.PUT.200",
        "publish.lake.GET.200",
        "publish.cdn.PUT.200",
    ):
        if not summary.get(required, {}).get("bytes"):
            raise ValueError(f"no transferred body for {required}")
    if not any(".HEAD." in key for key in summary):
        raise ValueError("no HEAD request reached storage")
    return summary
