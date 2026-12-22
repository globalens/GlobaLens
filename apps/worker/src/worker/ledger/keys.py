"""Object keys derived from content.

Everything a tier-1 worker writes outside the database goes to a key computed from the bytes
it writes. Two workers that do the same step write the same bytes to the same key, so the
worker that loses the lease has changed nothing that matters.
"""

import hashlib
from collections.abc import Callable
from datetime import datetime

from gdelt import Stream

from worker.stamps import day, format_stamp

__all__ = ["display_key", "free_keys", "holds", "lake_keys", "raw_key"]

COPIES = 8
"""How many names `free_keys` looks at. Each damaged name is one time that the store damaged this
file, so more than a few mean that it is the store."""

_FACTS = "lake/facts/gkg/v1/"
_DISPLAY = "lake/display/gkg/v1/"


def raw_key(stream: Stream, stamp: datetime, data: bytes) -> str:
    """Where a downloaded zip is kept: under the MD5 of the bytes that arrived, whether or not
    they are the bytes that were listed."""
    digest = hashlib.md5(data, usedforsecurity=False).hexdigest()
    return f"raw/gdelt/{stream.value}/dt={day(stamp)}/{digest}.zip"


def _both(facts: bytes, display: bytes) -> str:
    return hashlib.sha256(
        b"facts" + hashlib.sha256(facts).digest() + b"display" + hashlib.sha256(display).digest()
    ).hexdigest()[:32]


def holds(facts_key: str, facts: bytes, display: bytes) -> bool:
    """True when the pair that `facts_key` names holds the bytes it was named after."""
    return facts_key.endswith(f"-{_both(facts, display)}.parquet")


def lake_keys(
    stream: Stream, stamp: datetime, facts: bytes, display: bytes, *, copy: int = 0
) -> tuple[str, str]:
    """The keys of an interval's two lake files, facts first.

    Both carry one name under two prefixes, and the name holds one hash of both files. So the
    ledger's single `parquet_key` column, which stores the facts key, names the pair; and a
    change to either file gives both a new name.

    An object is never replaced. When a damaged one holds the name, the good files are stored
    under the next `copy` of it. The hash stays last, so `holds` proves a copy the same way.
    """
    again = f"copy{copy}-" if copy else ""
    interval = f"{stream.value}-{format_stamp(stamp)}"
    name = f"dt={day(stamp)}/{interval}-{again}{_both(facts, display)}.parquet"
    return _FACTS + name, _DISPLAY + name


def free_keys(
    get: Callable[[str], bytes | None],
    stream: Stream,
    stamp: datetime,
    facts: bytes,
    display: bytes,
) -> tuple[str, str] | None:
    """The first pair of keys where neither object would replace another: each is absent, or has
    these bytes already. None if every name holds a damaged one. It depends on the store alone, so
    a worker that starts again after a crash finds the same pair."""
    for copy in range(COPIES):
        facts_key, display_key = lake_keys(stream, stamp, facts, display, copy=copy)
        if get(facts_key) in (None, facts) and get(display_key) in (None, display):
            return facts_key, display_key
    return None


def display_key(facts_key: str) -> str:
    """The display file that belongs to a facts file."""
    if not facts_key.startswith(_FACTS):
        raise ValueError(f"not a facts key: {facts_key!r}")
    return _DISPLAY + facts_key.removeprefix(_FACTS)
