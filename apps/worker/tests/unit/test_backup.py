"""The backup file and its stores, without a database: what is refused, and what R2 is asked."""

import hashlib
import io
import json
import shutil
import subprocess
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from worker import backup
from worker.backup import FolderBackups, R2Backups, Unusable


def a_file(**changes: Any) -> bytes:
    out = io.BytesIO()
    body = b"1,2\n"
    tables = {
        name: {"columns": ["a"], "rows": 1, "sha256": hashlib.sha256(body).hexdigest()}
        for name in backup.TABLES
    }
    header = {"v": 1, "taken_at": "2026-12-21T02:40:00+00:00", "last_seq": 7, "tables": tables}
    with zipfile.ZipFile(out, "w") as archive:
        for name in backup.TABLES:
            archive.writestr(f"{name}.csv", body)
        archive.writestr("header.json", json.dumps(header | changes))
    return out.getvalue()


def test_a_whole_file_passes_and_a_changed_one_does_not() -> None:
    assert backup.check(a_file()).last_seq == 7
    wrong = {name: {"columns": ["a"], "rows": 1, "sha256": "0"} for name in backup.TABLES}
    for data in (b"", a_file()[:-30], a_file(v=2), a_file(tables={}), a_file(tables=wrong)):
        with pytest.raises(Unusable):
            backup.check(data)


def test_what_is_stored_is_encrypted_and_only_the_key_opens_it(tmp_path: Path) -> None:
    assert shutil.which("age-keygen"), "run the tests through mise, which provides age"
    mine, other = tmp_path / "mine", tmp_path / "other"
    for path in (mine, other):
        subprocess.run(["age-keygen", "-o", str(path)], check=True, capture_output=True, timeout=30)
    data = a_file()
    sealed = backup.seal(data, mine)
    assert b"header.json" in data and b"header.json" not in sealed
    assert backup.unseal(sealed, mine) == data
    with pytest.raises(Unusable):
        backup.unseal(sealed, other)
    with pytest.raises(Unusable):
        backup.unseal(sealed[:-1], mine)


def test_a_folder_lists_newest_first_and_never_replaces(tmp_path: Path) -> None:
    kept = FolderBackups(tmp_path)
    assert kept.names() == []
    names = [backup.name_at(datetime(2026, 12, day, 2, 40, tzinfo=UTC)) for day in (3, 1, 2)]
    for name in names:
        kept.put(name, b"x")
    (tmp_path / "ledger" / "notes.txt").write_text("not a backup")
    assert kept.names() == sorted(names, reverse=True)
    with pytest.raises(FileExistsError):
        kept.put(names[0], b"y")


def test_r2_is_listed_to_its_end_and_written_create_only() -> None:
    asked: list[dict[str, Any]] = []

    class Client:
        def list_objects_v2(self, **request: Any) -> dict[str, Any]:
            asked.append(request)
            if "ContinuationToken" not in request:
                contents = [{"Key": "ledger/20261201T024000Z.age"}, {"Key": "ledger/other"}]
                return {"Contents": contents, "IsTruncated": True, "NextContinuationToken": "t"}
            return {"Contents": [{"Key": "ledger/20261202T024000Z.age"}], "IsTruncated": False}

        def put_object(self, **request: Any) -> None:
            asked.append(request)

    kept = R2Backups(Client())
    assert kept.names() == ["ledger/20261202T024000Z.age", "ledger/20261201T024000Z.age"]
    kept.put("ledger/20261203T024000Z.age", b"x")
    assert asked[1]["ContinuationToken"] == "t"
    assert asked[2]["Bucket"] == "globalens-exports" and asked[2]["IfNoneMatch"] == "*"
