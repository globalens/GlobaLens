"""The nightly backup of the ledger: read, encrypt, store, read back.

    python -m worker.backup

A systemd timer runs it once a day on the primary (deploy/systemd/globalens-backup.timer). It
reads the ledger's three tables in one snapshot as the role `readonly`, encrypts them with age and
stores them in the private bucket `globalens-exports` under a name that is never written twice.
Then it reads the object back, decrypts it and checks every table against its hash. Only after that
does it ping the monitor, so a night without a good backup is a night without a ping.

The file is a zip of one CSV per table and a `header.json` that names each table's columns, rows
and hash. Columns go by name, so a backup made before a migration that adds a column can still be
loaded after it. `prov.source` is not in it: the migrations write that table.

**Settings:** GL_DATABASE_URL; GL_BACKUP_KEY_FILE, an age identity (docs/secrets.md); the bucket,
as GL_R2_ACCOUNT_ID with the two r2_exports_* files in GL_R2_SECRETS_DIR, or GL_BACKUP_DIR for a
local folder; GL_HEALTHCHECK_URL_FILE for the ping, none if unset.

Recovery is `worker.recovery`. Why it is built this way: docs/adr/0039-database-recovery.md.
"""

import hashlib
import io
import json
import logging
import os
import re
import subprocess
import sys
import time
import zipfile
from collections.abc import Mapping
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, LiteralString, Protocol, cast

from psycopg import sql

from worker.ledger.fence import Connection

__all__ = [
    "Backups",
    "FolderBackups",
    "Header",
    "R2Backups",
    "Unusable",
    "check",
    "configured",
    "load",
    "make",
    "name_at",
    "pack",
    "seal",
    "unseal",
]

log = logging.getLogger(__name__)

VERSION = 1
TABLES = ("ingest.publish_pass", "ingest.known_gap", "ingest.interval")
PREFIX = "ledger/"
AGE_SECONDS = 300
_NAME = re.compile(r"ledger/\d{8}T\d{6}Z\.age")
_CHUNK = 1 << 16

_COLUMNS: LiteralString = """
select attname::text from pg_attribute
 where attrelid = %s::regclass and attnum > 0 and not attisdropped
 order by attnum
"""


class Unusable(Exception):
    """A backup that cannot be read, or that is not whole."""


# --- Where backups are kept ------------------------------------------------------------------


class Backups(Protocol):
    def names(self) -> list[str]:
        """Every backup, newest first."""
        ...

    def get(self, name: str) -> bytes: ...

    def put(self, name: str, data: bytes) -> None:
        """Store a new backup. Never replaces one."""
        ...


class FolderBackups:
    """A local folder, for tests and for a replay on one machine."""

    def __init__(self, root: Path) -> None:
        self._root = root

    def names(self) -> list[str]:
        found = (str(p.relative_to(self._root)) for p in self._root.glob(f"{PREFIX}*"))
        return sorted((name for name in found if _NAME.fullmatch(name)), reverse=True)

    def get(self, name: str) -> bytes:
        return (self._root / name).read_bytes()

    def put(self, name: str, data: bytes) -> None:
        path = self._root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as out:
            out.write(data)


class R2Backups:
    def __init__(self, client: Any, bucket: str = "globalens-exports") -> None:
        self._client = client
        self._bucket = bucket

    def names(self) -> list[str]:
        found: list[str] = []
        more: dict[str, str] = {}
        while True:
            page = self._client.list_objects_v2(Bucket=self._bucket, Prefix=PREFIX, **more)
            found += [item["Key"] for item in page.get("Contents", [])]
            if not page.get("IsTruncated"):
                return sorted((name for name in found if _NAME.fullmatch(name)), reverse=True)
            more = {"ContinuationToken": page["NextContinuationToken"]}

    def get(self, name: str) -> bytes:
        with closing(self._client.get_object(Bucket=self._bucket, Key=name)["Body"]) as body:
            return cast("bytes", body.read())

    def put(self, name: str, data: bytes) -> None:
        self._client.put_object(
            Bucket=self._bucket,
            Key=name,
            Body=data,
            ContentType="application/octet-stream",
            CacheControl="private, no-store",
            IfNoneMatch="*",
        )


def configured(environ: Mapping[str, str]) -> tuple[Backups, Path] | None:
    """The backups and the age identity that the settings name; None if they name none."""
    key_file = environ.get("GL_BACKUP_KEY_FILE")
    if not key_file:
        return None
    folder = environ.get("GL_BACKUP_DIR")
    if folder:
        return FolderBackups(Path(folder)), Path(key_file)
    from worker.r2 import bucket_client

    secrets = Path(environ.get("GL_R2_SECRETS_DIR", "/run/secrets"))
    access_id, secret = (
        (secrets / f"r2_exports_{field}").read_text(encoding="ascii").strip()
        for field in ("access_key_id", "secret_access_key")
    )
    return R2Backups(bucket_client(environ["GL_R2_ACCOUNT_ID"], access_id, secret)), Path(key_file)


def name_at(time: datetime) -> str:
    return f"{PREFIX}{time.astimezone(UTC):%Y%m%dT%H%M%SZ}.age"


# --- Encryption ------------------------------------------------------------------------------


def _age(*arguments: str, data: bytes) -> bytes:
    try:
        done = subprocess.run(
            ["age", *arguments], input=data, capture_output=True, timeout=AGE_SECONDS, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise Unusable(f"age could not run: {type(error).__name__}") from None
    if done.returncode != 0:
        raise Unusable(f"age refused: exit status {done.returncode}")
    return done.stdout


def seal(data: bytes, key: Path) -> bytes:
    """Encrypt to the identity's own recipient: whoever holds the key file can read it."""
    return _age("--encrypt", "--identity", str(key), data=data)


def unseal(data: bytes, key: Path) -> bytes:
    return _age("--decrypt", "--identity", str(key), data=data)


# --- The file --------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Header:
    taken_at: str
    last_seq: int  # the last finished pass it holds
    tables: Mapping[str, Mapping[str, Any]]  # columns, rows and sha256 of each table


def _table(name: str) -> sql.Identifier:
    return sql.Identifier(*name.split("."))


def _columns(conn: Connection, table: str) -> list[str]:
    return [row[0] for row in conn.execute(_COLUMNS, (table,)).fetchall()]


def pack(conn: Connection) -> bytes:
    """The ledger as one snapshot. Refuses a ledger that never finished a pass: a database that
    was just lost must not become the newest backup."""
    out = io.BytesIO()
    tables: dict[str, dict[str, Any]] = {}
    with conn.transaction(), zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        conn.execute("set transaction isolation level repeatable read, read only")
        conn.execute("set local timezone to 'UTC'")
        found = conn.execute(
            "select now(), max(seq) from ingest.publish_pass where finished_at is not null"
        ).fetchone()
        if found is None or found[1] is None:
            raise Unusable("this ledger has no finished pass, so there is nothing to back up")
        for table in TABLES:
            columns = _columns(conn, table)
            digest = hashlib.sha256()
            statement = sql.SQL("copy {} ({}) to stdout (format csv)").format(
                _table(table), sql.SQL(", ").join(map(sql.Identifier, columns))
            )
            with (
                archive.open(f"{table}.csv", "w", force_zip64=True) as member,
                conn.cursor() as cursor,
            ):
                with cursor.copy(statement) as copy:
                    for block in copy:
                        digest.update(block)
                        member.write(block)
                rows = cursor.rowcount
            tables[table] = {"columns": columns, "rows": rows, "sha256": digest.hexdigest()}
        header = {
            "v": VERSION,
            "taken_at": found[0].isoformat(),
            "last_seq": found[1],
            "tables": tables,
        }
        archive.writestr("header.json", json.dumps(header, sort_keys=True, indent=1))
    return out.getvalue()


def check(data: bytes) -> Header:
    """Read a whole backup and compare it with its header. Raises Unusable."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            value = json.loads(archive.read("header.json"))
            if value["v"] != VERSION or set(value["tables"]) != set(TABLES):
                raise Unusable("not a backup that this release can read")
            for table, facts in value["tables"].items():
                digest = hashlib.sha256()
                with archive.open(f"{table}.csv") as member:
                    while block := member.read(_CHUNK):
                        digest.update(block)
                if digest.hexdigest() != facts["sha256"]:
                    raise Unusable(f"{table} is not what was backed up")
            return Header(value["taken_at"], value["last_seq"], value["tables"])
    except (zipfile.BadZipFile, KeyError, TypeError, ValueError) as error:
        raise Unusable(f"damaged: {type(error).__name__}") from None


def load(conn: Connection, data: bytes) -> Header:
    """Put a backup's rows into an empty ledger, in the caller's transaction. The gaps that the
    migrations wrote are there already and stay as they are."""
    header = check(data)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for table in TABLES:
            columns: list[str] = header.tables[table]["columns"]
            unknown = set(columns) - set(_columns(conn, table))
            if unknown:
                raise Unusable(f"{table} no longer has {', '.join(sorted(unknown))}")
            names = sql.SQL(", ").join(map(sql.Identifier, columns))
            parts = {"table": _table(table), "names": names}
            # The copy goes through a temporary table: COPY cannot skip a row that exists.
            conn.execute(
                sql.SQL(
                    "create temporary table loading on commit drop as"
                    " select {names} from {table} limit 0"
                ).format(**parts)
            )
            with (
                archive.open(f"{table}.csv") as member,
                conn.cursor() as cursor,
                cursor.copy(
                    sql.SQL("copy loading ({names}) from stdin (format csv)").format(names=names)
                ) as copy,
            ):
                while block := member.read(_CHUNK):
                    copy.write(block)
            conn.execute(
                sql.SQL(
                    "insert into {table} ({names}) select {names} from loading"
                    " on conflict do nothing"
                ).format(**parts)
            )
            conn.execute("drop table loading")
    return header


def make(conn: Connection, backups: Backups, key: Path, now: datetime) -> tuple[str, Header]:
    """Back up, read it back and check it. Returns the backup's name and header."""
    name = name_at(now)
    backups.put(name, seal(pack(conn), key))
    return name, check(unseal(backups.get(name), key))


def main(environ: Mapping[str, str]) -> int:
    from worker.__main__ import healthcheck_url
    from worker.db import connect
    from worker.freshness import ping

    logging.Formatter.converter = time.gmtime
    logging.basicConfig(level=logging.INFO, format="%(asctime)sZ %(levelname)s %(message)s")
    url = healthcheck_url()
    try:
        found = configured(environ)
        if found is None:
            raise Unusable("GL_BACKUP_KEY_FILE is not set")
        with connect(environ["GL_DATABASE_URL"]) as conn:
            name, header = make(conn, *found, datetime.now(UTC))
    except Exception as error:
        # An error of the store or the driver can name an account or a host: only its type leaves.
        reason = str(error) if isinstance(error, Unusable) else type(error).__name__
        log.exception("the backup failed")
        ping(url, f"the backup failed: {reason}")
        return 1
    rows = sum(table["rows"] for table in header.tables.values())
    log.info("backed up %d rows up to pass %d as %s", rows, header.last_seq, name)
    ping(url, None)
    return 0


if __name__ == "__main__":
    sys.exit(main(os.environ))
