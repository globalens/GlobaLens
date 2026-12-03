"""Conditionally deliver only the two validated public report documents."""

import hashlib
import json
import re
from collections.abc import Callable
from contextlib import closing
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError  # pyright: ignore[reportMissingTypeStubs]
from worker.r2 import bucket_client

from .. import stats
from ..cost.report import read_input
from .contract import MAX_BODY, encoded, record, retain_cost, validate
from .guard import Source, eligible


@dataclass(frozen=True)
class Candidate:
    source: Source
    generated: datetime
    body: dict[str, Any]

    @classmethod
    def parse(cls, kind: str, raw: object) -> "Candidate":
        fields = record(raw, ("source", "generated_at", "body"))
        stamp = stats.timestamp(fields["generated_at"])
        return cls(Source.parse(fields["source"]), stamp, validate(kind, fields["body"], stamp))

    def envelope(self) -> bytes:
        return encoded(
            {
                "source": asdict(self.source),
                "generated_at": stats.iso(self.generated),
                "body": self.body,
            }
        )


def temporary_client(account: str, secret_file: Path) -> Any:
    values = record(read_input(secret_file), ("accessKeyId", "secretAccessKey", "sessionToken"))
    if any(
        not isinstance(v, str)
        or not v
        or not v.isascii()
        or not v.isprintable()
        or any(c.isspace() for c in v)
        for v in values.values()
    ):
        raise ValueError("invalid reporting session")
    return bucket_client(
        account,
        values["accessKeyId"],
        values["secretAccessKey"],
        session_token=values["sessionToken"],
    )


def read(client: Any, key: str, kind: str) -> tuple[Candidate, str] | None:
    try:
        response = client.get_object(Bucket="globalens-cdn", Key=key)
    except ClientError as error:
        if error.response["Error"]["Code"] == "NoSuchKey":
            return None
        raise
    with closing(response["Body"]) as body:
        data = body.read(MAX_BODY + 1)
    etag = response["ETag"]
    meta = response["Metadata"]
    if (
        len(data) > MAX_BODY
        or not isinstance(etag, str)
        or not re.fullmatch(r'"[!#-~]{1,126}"', etag)
        or (hashlib.sha256(data).hexdigest() != meta["report-sha256"])
    ):
        raise ValueError("unverified existing report")
    source = {
        "epoch": int(meta["report-epoch"]),
        "seq": int(meta["report-seq"]),
        "manifest": meta["report-manifest"],
    }
    candidate = Candidate.parse(
        kind, {"source": source, "generated_at": meta["report-at"], "body": json.loads(data)}
    )
    return candidate, etag


def deliver(
    kind: str, candidate: Candidate, client: Any, check: Callable[[Source], Source] = eligible
) -> None:
    if kind not in ("cost", "stats"):
        raise ValueError("unknown public report")
    key = kind + ".json"
    for _ in range(3):
        check(candidate.source)
        old = read(client, key, kind)
        payload = candidate.body
        condition = {"IfNoneMatch": "*"}
        if old:
            prior, etag = old
            if (
                prior.generated > candidate.generated
                or prior.source.epoch > candidate.source.epoch
                or (
                    prior.source.epoch == candidate.source.epoch
                    and prior.source.seq > candidate.source.seq
                )
            ):
                return
            if kind == "cost":
                payload = retain_cost(prior.body, payload)
            if (
                prior.generated == candidate.generated
                and prior.source.epoch == candidate.source.epoch
            ):
                if prior.body != payload or prior.source != candidate.source:
                    raise ValueError("conflicting report at the same generation")
                return
            condition = {"IfMatch": etag}
        body = encoded(payload)
        check(candidate.source)
        try:
            client.put_object(
                Bucket="globalens-cdn",
                Key=key,
                Body=body,
                ContentType="application/json",
                CacheControl="public, max-age=60, must-revalidate",
                Metadata={
                    "report-at": stats.iso(candidate.generated),
                    "report-epoch": str(candidate.source.epoch),
                    "report-seq": str(candidate.source.seq),
                    "report-manifest": candidate.source.manifest,
                    "report-sha256": hashlib.sha256(body).hexdigest(),
                },
                **condition,
            )
            return
        except ClientError as error:
            if error.response["ResponseMetadata"]["HTTPStatusCode"] not in (
                409,
                412,
                500,
                502,
                503,
                504,
            ):
                raise
        except BotoCoreError:
            pass  # An ambiguous acknowledgement requires a new GET and a new guard check.
    raise ValueError("report delivery unresolved")
