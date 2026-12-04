"""Apply dated, reviewed publisher policy to the exact article host and URL."""

import hashlib
import json
import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from fnmatch import fnmatchcase
from pathlib import Path
from urllib.parse import quote, urlsplit

from .gloss import OutletPolicy, allowed
from .input import Title

log = logging.getLogger(__name__)

_RESERVATION = re.compile(
    r"\bai-input\s*=\s*no\b|\btdm[-_ ]?(?:rep|reservation)\b|^\s*(?:license|rsl)\s*:"
    r"|\brel\s*=\s*[\"']?license\b",
    flags=re.I | re.M,
)
_UNRESERVED = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~"


def _octets(path: str) -> str:
    def clean(match: re.Match[str]) -> str:
        char = chr(int(match.group()[1:], 16))
        return char if char in _UNRESERVED else match.group().upper()

    return quote(re.sub(r"%[0-9A-Fa-f]{2}", clean, path), safe="/?#[]@!$&'()*+,;=:%")


@dataclass(frozen=True)
class Rule:
    pattern: str
    length: int
    allow: bool


def _rules(text: str) -> list[Rule]:
    # urllib.robotparser in Python 3.13 uses the first prefix match. Publishers use
    # RFC 9309 wildcards, explicit end markers, and a specific Disallow after Allow: /.
    groups: list[tuple[set[str], list[Rule]]] = []
    agents: set[str] = set()
    rules: list[Rule] = []
    has_directive = False
    for line in text.splitlines():
        directive, _, value = line.partition("#")[0].partition(":")
        field, value = directive.strip().lower(), value.strip()
        if field == "user-agent":
            if has_directive:
                groups.append((agents, rules))
                agents = set[str]()
                rules = []
                has_directive = False
            agents.add(value.casefold())
        elif agents and field in {"allow", "disallow"}:
            has_directive = True
            if value:
                path = _octets(value.removesuffix("$"))
                # fnmatch's only wildcard here should be the asterisk defined by REP.
                pattern = path.replace("[", "[[]").replace("?", "[?]")
                if not value.endswith("$"):
                    pattern += "*"
                rules.append(Rule(pattern, len(path.replace("*", "")), field == "allow"))
    groups.append((agents, rules))
    agent = "globalensbot" if any("globalensbot" in names for names, _ in groups) else "*"
    return [rule for names, group in groups if agent in names for rule in group]


def _permits_url(rules: Sequence[Rule], url: str) -> bool:
    parts = urlsplit(url)
    target = _octets((parts.path or "/") + ("?" + parts.query if parts.query else ""))
    matches = [(rule.length, rule.allow) for rule in rules if fnmatchcase(target, rule.pattern)]
    return not matches or max(matches)[1]


def _snapshot(root: Path, name: str, digest: str) -> str:
    data = (root / name).read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("reviewed publisher policy has changed")
    return data.decode("utf-8-sig")


class Policies:
    def __init__(self, source: Path, today: date):
        self.today = today
        self.outlets: dict[str, OutletPolicy] = {}
        self.rules: dict[str, list[Rule]] = {}
        try:
            records = json.loads(source.read_text()).items()
        except (OSError, ValueError, AttributeError) as error:
            log.warning("Withholding translations: policy document %s", type(error).__name__)
            return
        for host, record in records:
            try:
                if type(record["reserved"]) is not bool:
                    raise ValueError("reserved must be a boolean")
                checked_on = date.fromisoformat(record["checked_on"])
                text = _snapshot(source.parent, record["robots"], record["sha256"])
                headers = _snapshot(source.parent, record["headers"], record["headers_sha256"])
            except (OSError, ValueError, KeyError, TypeError) as error:
                log.warning("Withholding translations for a publisher: %s", type(error).__name__)
                continue
            if not re.search(r"^\s*user-agent\s*:", text, re.I | re.M):
                continue
            status = re.findall(r"^HTTP/\S+\s+(\d{3})\b", headers, flags=re.I | re.M)
            if not status or status[-1] != "200":
                continue
            self.rules[host] = _rules(text)
            reserved = record["reserved"] or bool(_RESERVATION.search(text + "\n" + headers))
            self.outlets[host] = OutletPolicy(reserved, checked_on)

    def permits(self, title: Title) -> bool:
        return allowed(title.host, self.outlets, self.today) and _permits_url(
            self.rules[title.host], title.url
        )
