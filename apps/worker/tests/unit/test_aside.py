"""A repair, run through the real R2 client over a bucket in memory. No database: the lease and the
two writes at the end are replaced. `tests/pg/test_aside.py` has the rest.
"""

import hashlib
from datetime import UTC, datetime
from io import BytesIO
from typing import Any
from uuid import UUID

import pytest
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from botocore.response import StreamingBody  # pyright: ignore[reportMissingTypeStubs]
from gdelt import Stream
from worker.ledger import aside, keys
from worker.ledger.aside import Mended, Repair
from worker.r2 import R2Store

STAMP = datetime(2026, 11, 14, 14, 0, tzinfo=UTC)
URL = "http://data.gdeltproject.org/gdeltv2/20261114140000.gkg.csv.zip"


class Bucket:
    """What R2 does for the client: objects by key, and `If-None-Match: *` on a PUT."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def get_object(self, *, Key: str, **_: Any) -> dict[str, Any]:
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
        data = self.objects[Key]
        return {"Body": StreamingBody(BytesIO(data), len(data))}

    def put_object(self, *, Key: str, Body: bytes, IfNoneMatch: str = "", **_: Any) -> None:
        if IfNoneMatch == "*" and Key in self.objects:
            raise ClientError({"Error": {"Code": "PreconditionFailed"}}, "PutObject")
        self.objects[Key] = Body


@pytest.mark.parametrize("which", ["facts", "display"])
@pytest.mark.parametrize("harm", ["gone", "short"])
def test_a_repair_through_r2_replaces_no_object(
    which: str, harm: str, zipped: Any, gkg_file: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    data = zipped(gkg_file(Stream.ENGLISH, STAMP, 6))
    md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
    lake = Bucket()
    store = R2Store({"lake": lake, "raw": Bucket()})
    held = Repair(Stream.ENGLISH, STAMP, UUID(int=1), URL, len(data), md5, None, "", 1)
    restored: list[str] = []

    def restore(_: Any, __: Repair, parquet_key: str, rows: int, **___: Any) -> bool:
        restored.append(parquet_key)
        return True

    def lease(_: Any, **__: Any) -> Repair:
        return held

    monkeypatch.setattr(aside, "lease", lease)
    monkeypatch.setattr(aside, "restore", restore)
    conn: Any = None
    assert aside.run_one(conn, store, lambda _: data) is Mended.RESTORED
    pair = (restored[0], keys.display_key(restored[0]))
    harmed = pair[which == "display"].removeprefix("lake/")
    if harm == "gone":
        del lake.objects[harmed]
    else:
        lake.objects[harmed] = lake.objects[harmed][:-20]
    before = dict(lake.objects)

    assert aside.run_one(conn, store, lambda _: data) is Mended.RESTORED
    facts, display = store.get(restored[1]), store.get(keys.display_key(restored[1]))
    assert facts is not None and display is not None
    assert keys.holds(restored[1], facts, display)
    assert before.items() <= lake.objects.items(), "no object was replaced"
    assert (restored[1] == restored[0]) == (harm == "gone")
