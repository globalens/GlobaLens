"""Read an optional, atomically replaced catalogue of previously approved English lines.

Only the offline translator reads model files. The publisher checks exact input identity and
current publisher policy, then joins text to a newly built title shard. A missing, corrupt,
reserved, or expired entry falls back to the original.
"""

import hashlib
import json
import logging
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from gdelt.lang import LANGS
from glcore.untrusted import MAX_CHARS, sanitize

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Gloss:
    text: str
    model: str
    rough: bool


def gloss_columns(glosses: list[Gloss | None]) -> dict[str, list[str | None]]:
    return {
        "gloss": [g.text if g else None for g in glosses],
        "gloss_model": [g.model if g else None for g in glosses],
        "gloss_mark": [("mt-rough" if g.rough else "mt") if g else None for g in glosses],
    }


def source_host(outlet: str, url: str | None) -> str | None:
    if not url:
        return None
    try:
        parts = urlsplit(url)
        host = parts.hostname
    except ValueError:
        return None
    if (
        not host
        or parts.scheme not in {"http", "https"}
        or host.removeprefix("www.") != outlet.lower().removeprefix("www.")
    ):
        return None
    return host


def row_key(language: str, title: str, url: str) -> str:
    value = json.dumps([language, title, url], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(value.encode()).hexdigest()


@dataclass(frozen=True)
class Catalogue:
    version: str = ""
    outlets: frozenset[str] = frozenset()
    rows: dict[str, tuple[str, Gloss]] = field(default_factory=dict[str, tuple[str, Gloss]])

    def get(self, lang: int, title: str | None, url: str | None, outlet: str) -> Gloss | None:
        if not title or not url or not 0 < lang < len(LANGS):
            return None
        host = source_host(outlet, url)
        if not host or host not in self.outlets:
            return None
        match = self.rows.get(row_key(LANGS[lang].tag, title, url))
        return match[1] if match and match[0] == host else None


def read_catalogue(path: Path, today: date) -> Catalogue:
    data = path.read_bytes()
    document = json.loads(data)
    if document["v"] != 1:
        raise ValueError("unknown translation catalogue")
    allowed: set[str] = set()
    for host, policy in document["outlets"].items():
        age = (today - date.fromisoformat(policy["checked_on"])).days
        if policy["reserved"] is False and 0 <= age <= 7:
            allowed.add(host)
    rows: dict[str, tuple[str, Gloss]] = {}
    for key, (host, text, model, rough) in document["rows"].items():
        if (
            host in allowed
            and isinstance(text, str)
            and text
            and len(text) <= MAX_CHARS
            and sanitize(text) == text
            and isinstance(model, str)
            and model
            and type(rough) is bool
        ):
            rows[key] = (host, Gloss(text, model, rough))
    if not rows:
        return Catalogue()
    version = hashlib.sha256(data + json.dumps(sorted(allowed)).encode()).hexdigest()
    return Catalogue(version, frozenset(allowed), rows)


class CatalogueFile:
    """Check for atomic replacement or policy expiry once per publishing pass."""

    def __init__(self, path: Path):
        self.path = path
        self._stamp: tuple[int, int, int, date] | None = None
        self._catalogue = Catalogue()

    def current(self, today: date) -> Catalogue:
        try:
            stat = self.path.stat()
            stamp = (stat.st_ino, stat.st_mtime_ns, stat.st_size, today)
            if stamp != self._stamp:
                self._catalogue = read_catalogue(self.path, today)
                self._stamp = stamp
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            if self._stamp is not None or not isinstance(error, FileNotFoundError):
                log.warning(
                    "Original titles only; translation catalogue error: %s", type(error).__name__
                )
            self._stamp = None
            self._catalogue = Catalogue()
        return self._catalogue
