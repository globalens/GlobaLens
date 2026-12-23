"""Draft English lines offline and publish approved results to a private replay."""

import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from collections.abc import Callable, Set
from itertools import batched
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any, cast

from glcore.untrusted import sanitize
from worker.translation import Gloss, row_key

from .gloss import Assessment, review_key, valid_output
from .input import Title, TitleSource
from .install import LOCK
from .policy import Policies
from .replay import Replay

ENGINE = Path(__file__).with_name("translate.mjs")
REVIEW_FIELDS = ("reviewed_outputs", "assessments", "judgments")


def draft(
    source: TitleSource,
    policy: Policies,
    installed: Path,
    lang: str,
    destination: Path,
    limit: int | None,
) -> int:
    """Choose distinct policy-eligible inputs before running the model, in stable sample order."""
    model = json.loads(LOCK.read_text())["models"][lang]["revision"]
    titles = {
        title.text
        for title in source.titles()
        if title.lang == lang and policy.permits(title) and sanitize(title.text) == title.text
    }
    ordered = sorted(titles, key=lambda text: review_key(lang, model, text, ""))
    if limit is not None:
        ordered = ordered[:limit]
    batches = [list(batch) for batch in batched(ordered, 32, strict=False)]
    request = "".join(json.dumps(batch, ensure_ascii=False) + "\n" for batch in batches)
    if isinstance(source, Replay) and destination.resolve().is_relative_to(source.source):
        raise ValueError("drafts must be written outside the source replay")
    if not ordered:
        with NamedTemporaryFile(dir=destination.parent, delete=False) as empty:
            pass
        os.replace(empty.name, destination)
        return 0
    process = subprocess.run(
        ["node", str(ENGINE), str(installed.resolve()), lang],
        text=True,
        input=request,
        capture_output=True,
        check=False,
        timeout=max(120, 5 * len(ordered)),
    )
    if process.returncode:
        raise RuntimeError(f"offline translator exited with status {process.returncode}")
    with NamedTemporaryFile("w", dir=destination.parent, encoding="utf-8", delete=False) as out:
        for batch, line in zip(batches, process.stdout.splitlines(), strict=True):
            for text, output in zip(batch, json.loads(line), strict=True):
                valid = isinstance(output, str) and valid_output(text, output)
                item = {
                    "language": lang,
                    "model": model,
                    "title": text,
                    "text": output,
                    "valid": valid,
                    "key": review_key(lang, model, text, output),
                }
                out.write(json.dumps(item, ensure_ascii=False) + "\n")
    os.replace(out.name, destination)
    return len(ordered)


def headline_key(lang: str, model: str, title: str) -> str:
    """Names a headline and not one wording of its English line."""
    return review_key(lang, model, title, "")


def read_review(review: dict[str, Any]) -> tuple[dict[str, Assessment], set[str], set[str]]:
    """What a review file approves by language, passes line by line, and keeps out.

    The last set holds the key of every line a reviewer did not pass, and of its headline: a rerun
    may word the same mistake differently. "Unsure" is not a pass, and a line judged twice needs
    both. Whatever could hide a "no" raises, and then nothing is published at all.
    """
    for name, value in review.items():
        if name not in REVIEW_FIELDS and isinstance(value, list | dict):
            raise ValueError(f"unknown list {name!r}: put its entries in judgments, or remove it")
    assessments = {
        lang: Assessment(**study) for lang, study in review.get("assessments", {}).items()
    }
    if assessments and "judgments" not in review:
        raise ValueError("assessments need the judgments they were made from")
    judgments = review.get("judgments", [])
    if not isinstance(judgments, list):
        raise ValueError("judgments must be a list")
    out: set[str] = set()
    for item in cast(list[dict[str, str]], judgments):
        if item["judgment"] not in ("adequate", "misleading", "unsure"):
            raise ValueError("unknown judgment")
        key = item["key"]
        if item["judgment"] == "adequate":
            continue
        out.add(key)
        # Without an approved language only exact lines are published, and the key is enough.
        if "headline" in item or assessments:
            if not re.fullmatch("[0-9a-f]{64}", item["headline"]):
                raise ValueError("a judgment names no headline")
            out.add(item["headline"])
    return assessments, set(review.get("reviewed_outputs", [])), out


def approved(
    drafts: list[Path],
    exact: set[str],
    assessments: dict[str, Assessment],
    out: Set[str] = frozenset(),
) -> dict[str, dict[str, Gloss]]:
    pins = json.loads(LOCK.read_text())["models"]
    result: dict[str, dict[str, Gloss]] = defaultdict(dict)
    for file in drafts:
        with file.open(encoding="utf-8") as handle:
            for line in handle:
                row = json.loads(line)
                lang, model, title, text = (row[k] for k in ("language", "model", "title", "text"))
                if (
                    lang not in pins
                    or model != pins[lang]["revision"]
                    or not valid_output(title, text)
                ):
                    continue
                key = review_key(lang, model, title, text)
                rough = None
                refused = headline_key(lang, model, title) in out and key not in exact
                if key in out or refused:
                    pass  # a language's approval is an average; this headline's line was read
                elif lang in assessments:
                    rough = assessments[lang].rough_for(model)
                elif key in exact:
                    rough = False
                if rough is not None:
                    result[lang][title] = Gloss(text, model, rough)
    return result


def reviewed_lookup(
    policy: Policies,
    drafts: list[Path],
    review_file: Path,
) -> Callable[[Title], Gloss | None]:
    try:
        assessments, exact, out = read_review(json.loads(review_file.read_text()))
    except (OSError, ValueError, TypeError, AttributeError, KeyError) as error:
        print(f"The review file cannot be used, so nothing is published: {error}", file=sys.stderr)
        assessments = dict[str, Assessment]()
        exact = set[str]()
        out = set[str]()
    glosses = approved(drafts, exact, assessments, out)

    def lookup(title: Title) -> Gloss | None:
        if not policy.permits(title):
            return None
        return glosses.get(title.lang, {}).get(title.text)

    return lookup


def catalogue(
    source: TitleSource,
    policy: Policies,
    lookup: Callable[[Title], Gloss | None],
    destination: Path,
) -> int:
    fresh = {
        host: {"checked_on": status.checked_on.isoformat(), "reserved": status.reserved}
        for host, status in policy.outlets.items()
    }
    entries: dict[str, tuple[str, str, str, bool]] = {}
    for title in source.titles():
        item = lookup(title)
        if item:
            entries[row_key(title.lang, title.text, title.url)] = (
                title.host,
                item.text,
                item.model,
                item.rough,
            )
    data = json.dumps(
        {"v": 1, "outlets": fresh, "rows": entries}, ensure_ascii=False, sort_keys=True
    )
    if not destination.exists() or destination.read_text() != data:
        with NamedTemporaryFile("w", dir=destination.parent, delete=False, encoding="utf-8") as out:
            out.write(data)
        os.replace(out.name, destination)
    return len(entries)
