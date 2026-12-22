"""Whether a new server could rebuild the ledger, asked before the old server is erased.

The new server does the work itself: its role guard loads the newest backup that opens and adds the
journal's passes since then, or all of them if no backup opens (worker.recovery, ADR-0039). If that
cannot work, the ledger on the old disk is the last one, and erasing it would end the history. So
this follows the same way with the same keys, and writes nothing.
"""

import hashlib
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from worker import backup
from worker.backup import Backups
from worker.manifest import read_now
from worker.recovery import BACKUPS_TRIED

log = logging.getLogger(__name__)


class Lost(Exception):
    """The ledger could not be rebuilt from what is stored. Its text may be public."""


@dataclass(frozen=True)
class History:
    seq: int  # the pass that now.json names
    backup: int | None  # the last pass of the backup it starts from; None without one
    passes: int  # how many the journal adds


def _backup(backups: Backups, key: Path) -> int | None:
    """The last pass in the newest backup that opens."""
    try:
        names = backups.names()[:BACKUPS_TRIED]
    except Exception as error:  # its text can name the account
        log.warning("the backups cannot be listed: %s", type(error).__name__)
        return None
    for name in names:
        try:
            return backup.check(backup.unseal(backups.get(name), key)).last_seq
        except Exception as error:
            log.warning("%s does not open: %s", name, type(error).__name__)
    return None


def find(
    pointer: bytes, get: Callable[[str], bytes | None], backups: Backups, key: Path
) -> History:
    """Follow the journal from `pointer` to a backup, or to the first pass. `get` reads the public
    bucket. Raises Lost if there is a gap."""
    try:
        now = read_now(pointer)
    except (ValueError, KeyError, TypeError):
        raise Lost("now.json is not one that this release can read") from None
    known = _backup(backups, key)
    name, above, passes = now.journal, now.seq + 1, 0
    while name is not None:
        data = get(name)
        if data is None:
            raise Lost(f"{name} is missing")
        if hashlib.sha256(data).hexdigest()[:32] != name.rsplit("/", 1)[-1].removesuffix(".json"):
            raise Lost(f"{name} is damaged")
        record = json.loads(data)
        if record["seq"] >= above or (passes == 0 and record["seq"] != now.seq):
            raise Lost(f"{name} is not the journal of the pass that names it")
        if record["seq"] == known:
            return History(now.seq, known, passes)
        above, name, passes = record["seq"], record["previous"], passes + 1
        if name is None and record["after"] == 0:
            return History(now.seq, None, passes)
    raise Lost("the journal does not go back to a backup or to the first pass")
