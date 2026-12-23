"""Whether a new server could rebuild the ledger, asked before the old server is erased.

The new server does the work itself: its role guard loads the newest backup that opens and belongs
to the public history, and adds the journal's passes since then, or all of them if there is no such
backup (worker.recovery, ADR-0039). If that cannot work, the ledger on the old disk is the last one,
and erasing it would end the history. So this follows the same way with the same keys, and writes
nothing.
"""

import csv
import hashlib
import io
import json
import logging
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

from worker import backup
from worker.backup import Backups
from worker.manifest import Now, read_now
from worker.recovery import BACKUPS_TRIED

log = logging.getLogger(__name__)


class Lost(Exception):
    """The ledger could not be rebuilt from what is stored. Its text may be public."""


@dataclass(frozen=True)
class History:
    seq: int  # the pass that now.json names
    backup: int | None  # the last pass of the backup it starts from; None without one
    passes: int  # how many the journal adds
    kept: int | None  # how many backups are stored; None if that cannot be found out


def _last_pass(data: bytes) -> tuple[int, str]:
    """The last finished pass that a backup holds: its number and its manifest's key."""
    header = backup.check(data)
    columns: list[str] = header.tables["ingest.publish_pass"]["columns"]
    seq, manifest = columns.index("seq"), columns.index("manifest_key")
    with (
        zipfile.ZipFile(io.BytesIO(data)) as archive,
        archive.open("ingest.publish_pass.csv") as member,
    ):
        for row in csv.reader(io.TextIOWrapper(member, "utf-8", newline="")):
            if row[seq] == str(header.last_seq):
                return header.last_seq, row[manifest]
    raise backup.Unusable(f"pass {header.last_seq} is not in it")


def _starts(backups: Backups, names: list[str], key: Path) -> Iterator[tuple[int, str] | None]:
    """Where the new server could start, in the order it tries them: the last pass of each backup
    that opens, newest first, then None for the journal alone."""
    for name in names[:BACKUPS_TRIED]:
        try:
            start = _last_pass(backup.unseal(backups.get(name), key))
        except Exception as error:
            log.warning("%s does not open: %s", name, type(error).__name__)
        else:
            yield start
    yield None


def _follow(
    now: Now, get: Callable[[str], bytes | None], start: tuple[int, str] | None
) -> tuple[int | None, int]:
    """Follow the journal from `now` to `start`, or to the first pass. Returns the backup's last
    pass and how many the journal adds. Raises Lost."""
    name, above, passes = now.journal, now.seq + 1, 0
    while name is not None:
        data = get(name)
        if data is None:
            raise Lost(f"{name} is missing")
        if hashlib.sha256(data).hexdigest()[:32] != name.rsplit("/", 1)[-1].removesuffix(".json"):
            raise Lost(f"{name} is damaged")
        record = json.loads(data)
        seq, manifest = record["seq"], record["manifest"]
        if seq >= above or (passes == 0 and (seq, manifest) != (now.seq, now.manifest)):
            raise Lost(f"{name} is not the journal of the pass that names it")
        if start is not None and seq <= start[0]:
            # The numbers alone prove nothing: another ledger counts from 1 too.
            if (seq, f"cdn/{manifest}") != start:
                raise Lost(f"the backup up to pass {start[0]} is not of this history")
            return seq, passes
        above, name, passes = seq, record["previous"], passes + 1
        if name is None and record["after"] == 0 and start is None:
            return None, passes
    raise Lost("the journal does not go back to a backup or to the first pass")


def find(
    pointer: bytes, get: Callable[[str], bytes | None], backups: Backups, key: Path
) -> History:
    """What the new server will start from. `get` reads the public bucket. Raises Lost if no backup
    and not the journal alone can bring the ledger back."""
    try:
        now = read_now(pointer)
    except (ValueError, KeyError, TypeError):
        raise Lost("now.json is not one that this release can read") from None
    names: list[str] = []
    kept: int | None = None
    try:
        names = backups.names()
        kept = len(names)
    except Exception as error:  # its text can name the account
        log.warning("the backups cannot be listed: %s", type(error).__name__)
    why = Lost("now.json names no journal")
    for start in _starts(backups, names, key):
        try:
            return History(now.seq, *_follow(now, get, start), kept)
        except Lost as error:
            if start is not None:
                log.warning("a backup does not help: %s", error)
            why = error
    raise why
