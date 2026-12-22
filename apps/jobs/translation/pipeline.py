"""Draft English lines offline and publish approved results to a private replay."""

import json
import os
import subprocess
from collections import defaultdict
from collections.abc import Callable, Set
from itertools import batched
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import cast

from glcore.untrusted import sanitize
from worker.translation import Gloss, row_key

from .gloss import Assessment, review_key, valid_output
from .input import Title, TitleSource
from .install import LOCK
from .policy import Policies
from .replay import Replay

ENGINE = Path(__file__).with_name("translate.mjs")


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


def rejected(judgments: list[dict[str, str]]) -> set[str]:
    """The lines a reviewer read and did not pass. "Unsure" is not a pass, and a line judged twice
    needs both. An entry that cannot be read raises, which withholds everything: a lost "no" would
    publish the line it was about."""
    for item in judgments:
        if item["judgment"] not in ("adequate", "misleading", "unsure"):
            raise ValueError("unknown judgment")
    return {item["key"] for item in judgments if item["judgment"] != "adequate"}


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
                if key in out:
                    pass  # a language's approval is an average; this line was read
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
        review = json.loads(review_file.read_text())
        assessments = {
            lang: Assessment(**study) for lang, study in review.get("assessments", {}).items()
        }
        exact = set(review.get("reviewed_outputs", []))
        judgments = review.get("judgments", [])
        if not isinstance(judgments, list):
            raise ValueError("judgments must be a list")
        out = rejected(cast(list[dict[str, str]], judgments))
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        assessments = {}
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
