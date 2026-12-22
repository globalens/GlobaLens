#!/usr/bin/env python3
"""Make the daily reports' credential, just before they run (globalens-reports.service).

The container that uploads the reports must not hold a key to the whole public bucket. R2 lets
whoever holds a key sign a smaller, short-lived one from it, without a request to anyone. This
signs one that can read and write exactly cost.json and stats.json for an hour, from the
publisher's key, and leaves it where Compose mounts it from. Standard library only.

https://developers.cloudflare.com/r2/api/s3/temporary-credentials/
"""

import base64
import hashlib
import hmac
import json
import os
import sys
import time
from pathlib import Path

BUCKET = "globalens-cdn"
OBJECTS = ["cost.json", "stats.json"]
SECONDS = 3600


def encoded(value: object) -> str:
    data = value if isinstance(value, bytes) else json.dumps(value, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def session(account: str, key_id: str, secret: str, now: int) -> dict[str, str]:
    claims = {
        "bucket": BUCKET,
        "actions": ["GetObject", "PutObject"],
        "paths": {"prefixPaths": [], "objectPaths": OBJECTS},
        "sub": account,
        "iss": key_id,
        "aud": f"{account}.r2.cloudflarestorage.com",
        "iat": now,
        "exp": now + SECONDS,
    }
    text = f"{encoded({'alg': 'HS256', 'typ': 'JWT'})}.{encoded(claims)}"
    signed = f"{text}.{encoded(hmac.digest(secret.encode(), text.encode(), 'sha256'))}"
    return {
        "accessKeyId": key_id,
        "secretAccessKey": hashlib.sha256(signed.encode()).hexdigest(),
        "sessionToken": base64.b64encode(f"jwt/{signed}".encode()).decode(),
    }


def main(etc: Path) -> None:
    lines = (etc / "node.env").read_text(encoding="utf-8").splitlines()
    account = dict(line.split("=", 1) for line in lines if "=" in line)["GL_R2_ACCOUNT_ID"]
    folder = etc / "secrets"  # only root may enter it; the files in it are for the containers
    key_id, secret = (
        (folder / f"r2_cdn_{name}").read_text(encoding="utf-8").strip()
        for name in ("access_key_id", "secret_access_key")
    )
    partial = folder / ".report_session.partial"
    partial.write_text(json.dumps(session(account, key_id, secret, int(time.time()))))
    partial.chmod(0o444)
    os.replace(partial, folder / "report_session")


if __name__ == "__main__":
    main(Path(sys.argv[1] if sys.argv[1:] else "/etc/globalens"))
