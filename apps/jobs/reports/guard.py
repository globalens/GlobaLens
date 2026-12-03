"""Guard both the scheduled read and each attempted report write."""

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import LiteralString, cast

import psycopg
from worker.guard import database_epoch, read_lock, read_now_json, role_refusal

from .contract import count, record

QUERY = Path(__file__).resolve().parents[3] / "db/reports/eligible.sql"


@dataclass(frozen=True)
class Source:
    epoch: int
    seq: int
    manifest: str

    @classmethod
    def parse(cls, value: object) -> "Source":
        fields = record(value, ("epoch", "seq", "manifest"))
        manifest = fields["manifest"]
        if not isinstance(manifest, str) or not re.fullmatch(
            r"live/dt=[0-9]{4}-[0-9]{2}-[0-9]{2}/manifest/[0-9a-f]{32}\.json", manifest
        ):
            raise ValueError("invalid source manifest")
        return cls(count(fields["epoch"]), count(fields["seq"]), manifest)


def eligible(source: Source | None = None) -> Source:
    lock = read_lock(Path(os.environ["GL_PROD_LOCK"]))
    if role_refusal(lock, os.environ["GL_NODE"], "reports"):
        raise ValueError("reports refused on this node")
    pointer = json.loads(read_now_json(os.environ["GL_NOW_JSON"]))
    current = Source.parse(
        {"epoch": pointer.get("epoch", 0), "seq": pointer["seq"], "manifest": pointer["manifest"]}
    )
    source = source or current
    if source.epoch != current.epoch or source.seq > current.seq:
        raise ValueError("source belongs to another publication history")
    with psycopg.connect(
        user="readonly",
        connect_timeout=5,
        options="-c default_transaction_read_only=on -c statement_timeout=5000",
    ) as conn:
        epoch = database_epoch(conn)
        row = conn.execute(
            cast("LiteralString", QUERY.read_text()),
            {
                "current_seq": current.seq,
                "current_manifest": "cdn/" + current.manifest,
                "source_seq": source.seq,
                "source_manifest": "cdn/" + source.manifest,
            },
        ).fetchone()
    if epoch != current.epoch or row != (True, True, current.seq):
        raise ValueError("public pointer and finished ledger history disagree")
    return current
