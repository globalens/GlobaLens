"""Eligibility and exact-output review for offline English glosses."""

import hashlib
import json
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date

from glcore.untrusted import MAX_CHARS, sanitize


@dataclass(frozen=True)
class OutletPolicy:
    reserved: bool
    checked_on: date


def allowed(origin: str, policies: Mapping[str, OutletPolicy], today: date) -> bool:
    policy = policies.get(origin)
    return bool(policy and not policy.reserved and 0 <= (today - policy.checked_on).days <= 7)


@dataclass(frozen=True)
class Assessment:
    model: str
    total: int
    adequate: int
    human_checked: int

    def rough_for(self, model: str) -> bool | None:
        """None withholds the language. A false rough mark means the language passed."""
        if (
            self.model != model
            or self.total < 200
            or not 0 <= self.adequate <= self.total
            or not self.total / 5 <= self.human_checked <= self.total
            or self.adequate < self.total * 0.70
        ):
            return None
        return self.adequate < self.total * 0.90


def review_key(lang: str, model: str, title: str, gloss: str) -> str:
    data = json.dumps([lang, model, title, gloss], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


_UNSAFE = re.compile(r"</?[a-z][^>]*>|https?://|www\.|\uFFFD", re.I)
_LOOP = re.compile(r"\b(\w+(?:\s+\w+){0,2})\b(?:\s+\1\b){3,}", re.I)
_NUMBER = re.compile(r"\d+")


def valid_output(title: str, candidate: str) -> bool:
    """A conservative surface filter. Semantic adequacy is evaluated separately."""
    if (
        not candidate
        or len(candidate) > MAX_CHARS
        or candidate != sanitize(candidate)
        or title.casefold() == candidate.casefold()
        or _UNSAFE.search(candidate)
        or _LOOP.search(candidate)
        or len(candidate) > max(40, len(title) * 4)
    ):
        return False
    # Changing an identifier or a quantity is a frequent misleading headline error.
    if sorted(_NUMBER.findall(candidate)) != sorted(_NUMBER.findall(title)):
        return False
    letters = [c for c in candidate if c.isalpha()]
    return bool(
        letters and sum("LATIN" in unicodedata.name(c, "") for c in letters) / len(letters) >= 0.8
    )
