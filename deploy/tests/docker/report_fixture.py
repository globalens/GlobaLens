"""A synthetic two-object session at the isolated TLS origin. Verify the SigV4 request."""

import hashlib
import hmac
import json
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from threading import Lock
from typing import Any

from botocore.auth import S3SigV4Auth  # pyright: ignore[reportMissingTypeStubs]
from botocore.awsrequest import AWSRequest  # pyright: ignore[reportMissingTypeStubs]
from botocore.credentials import Credentials  # pyright: ignore[reportMissingTypeStubs]

objects: dict[str, tuple[bytes, str, dict[str, str]]] = {}
lock = Lock()


def handle(req: BaseHTTPRequestHandler) -> None:
    keys = json.loads(Path("/fixture/report-signer.json").read_bytes())
    status = 403
    data = b""
    headers: dict[str, str] = {}
    body = req.rfile.read(int(req.headers.get("Content-Length", 0)))
    if allowed(req, keys, body):
        with lock:
            previous = objects.get(req.path)
            if req.command == "GET" and previous:
                data, etag, meta = previous
                headers = {"ETag": etag, **meta}
                status = 200
            elif req.command == "GET":
                data = b"<Error><Code>NoSuchKey</Code></Error>"
                status = 404
            elif (not previous and req.headers.get("If-None-Match") == "*") or (
                previous and req.headers.get("If-Match") == previous[1]
            ):
                etag = '"' + hashlib.sha256(body).hexdigest() + '"'
                meta = {
                    h.lower(): v
                    for h, v in req.headers.items()
                    if h.lower().startswith("x-amz-meta-")
                }
                objects[req.path] = body, etag, meta
                status = 200
            else:
                data = b"<Error><Code>PreconditionFailed</Code></Error>"
                status = 412
    req.send_response(status)
    for name, val in headers.items():
        req.send_header(name, val)
    req.send_header("Content-Length", str(len(data)))
    req.end_headers()
    req.wfile.write(data)


def allowed(req: BaseHTTPRequestHandler, keys: dict[str, str], body: bytes) -> bool:
    if req.path not in (
        "/globalens-cdn/cost.json",
        "/globalens-cdn/stats.json",
    ) or req.command not in ("GET", "PUT"):
        return False
    auth = req.headers.get("Authorization", "")
    if req.headers.get("X-Amz-Security-Token") != keys["sessionToken"] or not auth.startswith(
        "AWS4-HMAC-SHA256 Credential=" + keys["accessKeyId"] + "/"
    ):
        return False
    try:
        signed = auth.split("SignedHeaders=", 1)[1].split(",", 1)[0].split(";")
        signature = auth.split("Signature=", 1)[1]
        if "x-amz-security-token" not in signed:
            return False
        if req.command == "PUT" and not ({"if-match", "if-none-match"} & set(signed)):
            return False
        request: Any = AWSRequest(
            method=req.command,
            url="https://" + req.headers["Host"] + req.path,
            headers={h: req.headers[h] for h in signed},
            data=body,
        )
        request.context["timestamp"] = req.headers["X-Amz-Date"]
        signer: Any = S3SigV4Auth(
            Credentials(keys["accessKeyId"], keys["secretAccessKey"], keys["sessionToken"]),
            "s3",
            "auto",
        )
        if req.headers.get("X-Amz-Content-SHA256") != hashlib.sha256(body).hexdigest():
            return False
        canonical = signer.canonical_request(request)
        expected = signer.signature(signer.string_to_sign(request, canonical), request)
        return hmac.compare_digest(signature, expected)
    except (KeyError, IndexError, TypeError, ValueError):
        return False


def analytics(req: BaseHTTPRequestHandler) -> None:
    query = json.loads(req.rfile.read(int(req.headers["Content-Length"])))
    variables = query["variables"]
    valid = (
        req.path == "/client/v4/graphql"
        and req.headers.get("Authorization") == "Bearer fixture-analytics"
    )
    if not valid:
        req.send_error(403)
        return
    limits = {
        "enabled": True,
        "maxPageSize": 128,
        "maxDuration": 31 * 86400,
        "notOlderThan": 32 * 86400,
    }
    if "query Settings" in query["query"]:
        fields = {
            "settings": dict.fromkeys(
                ("r2OperationsAdaptiveGroups", "r2StorageAdaptiveGroups"), limits
            )
        }
    elif "query Operations" in query["query"]:
        fields = {
            "rows": [
                {
                    "dimensions": {"actionType": "GetObject", "responseStatusCode": 200},
                    "sum": {"requests": 1},
                }
            ]
        }
    else:
        fields = {
            "rows": [
                {
                    "dimensions": {"datetime": variables["start"]},
                    "max": {"payloadSize": 100, "metadataSize": 2, "objectCount": 1},
                }
            ]
        }
    data = json.dumps({"data": {"viewer": {"accounts": [fields]}}}).encode()
    req.send_response(200)
    req.send_header("Content-Length", str(len(data)))
    req.end_headers()
    req.wfile.write(data)
