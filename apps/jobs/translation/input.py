"""Policy-checkable display titles, before or after their first publication."""

import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from gdelt import LANGS, Stream
from worker.ledger.keys import lake_keys
from worker.shards import read_articles
from worker.stamps import parse_stamp
from worker.translation import source_host


@dataclass(frozen=True)
class Title:
    lang: str
    text: str
    host: str
    url: str


def title_of(lang: int, text: str | None, outlet: str, url: str | None) -> Title | None:
    host = source_host(outlet, url)
    if host and url and text and 0 < lang < len(LANGS):
        return Title(LANGS[lang].tag, text, host, url)
    return None


class TitleSource(Protocol):
    def titles(self) -> Iterator[Title]: ...


class LakeIntervals:
    """Use exact loaded interval keys, including the paired display/facts content digest."""

    def __init__(self, keys: list[Path]):
        self.keys = keys

    def titles(self) -> Iterator[Title]:
        for path in self.keys:
            match = re.fullmatch(
                r"(english|translated)-(\d{14})-(?:copy(\d)-)?[a-f0-9]{32}\.parquet", path.name
            )
            if not match or path.parent.parent.name != "v1":
                raise ValueError("expected an immutable interval facts file")
            stamp = parse_stamp(match[2])
            stream = Stream(match[1])
            root = path.resolve().parents[5]
            key = path.resolve().relative_to(root).as_posix()
            if not key.startswith("lake/facts/gkg/v1/"):
                raise ValueError("expected the facts file under lake/facts/gkg/v1")
            facts = path.read_bytes()
            display = (root / key.replace("lake/facts/", "lake/display/", 1)).read_bytes()
            copy = int(match[3] or 0)  # a repaired interval has a name of its own
            if lake_keys(stream, stamp, facts, display, copy=copy)[0] != key:
                raise ValueError("interval disagrees with its content key")
            for row in read_articles(stream, stamp, facts, display):
                value = title_of(row.lang, row.title, row.outlet, row.url)
                if value:
                    yield value
