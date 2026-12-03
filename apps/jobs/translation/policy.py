"""Apply reviewed, dated robots snapshots to the exact article host and URL."""

import hashlib
import json
import re
from datetime import date
from pathlib import Path
from urllib.robotparser import RobotFileParser

from .gloss import OutletPolicy, allowed
from .replay import Title

_RESERVATION = re.compile(
    r"\bai-input\s*=\s*no\b|\btdm[-_ ]?(?:rep|reservation)\b|^\s*(?:license|rsl)\s*:",
    flags=re.I | re.M,
)


class Policies:
    def __init__(self, source: Path, today: date):
        self.today = today
        self.outlets: dict[str, OutletPolicy] = {}
        self.robots: dict[str, RobotFileParser] = {}
        for host, record in json.loads(source.read_text()).items():
            if type(record["reserved"]) is not bool:
                raise ValueError("reserved must be a boolean")
            data = (source.parent / record["robots"]).read_bytes()
            if hashlib.sha256(data).hexdigest() != record["sha256"]:
                raise ValueError("reviewed robots snapshot has changed")
            text = data.decode("utf-8-sig")
            if not re.search(r"^\s*user-agent\s*:", text, re.I | re.M):
                continue
            rules = RobotFileParser()
            rules.parse(text.splitlines())
            self.robots[host] = rules
            reserved = record["reserved"] or bool(_RESERVATION.search(text))
            self.outlets[host] = OutletPolicy(reserved, date.fromisoformat(record["checked_on"]))

    def permits(self, title: Title) -> bool:
        return allowed(title.host, self.outlets, self.today) and self.robots[title.host].can_fetch(
            "GlobaLensBot", title.url
        )
