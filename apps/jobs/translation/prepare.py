"""Refresh private offline translation work from a loaded cut, reusing current outputs."""

import fcntl
import json
import os
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

from glcore.untrusted import sanitize

from .gloss import review_key, valid_output
from .input import Title, TitleSource
from .install import LOCK
from .pipeline import catalogue, draft, reviewed_lookup
from .policy import Policies
from .replay import Replay


@dataclass
class Rows:
    items: list[Title]

    def titles(self) -> Iterator[Title]:
        return iter(self.items)


def prepare(
    source: TitleSource,
    policy: Policies,
    models: Path,
    languages: list[str],
    state: Path,
    review: Path,
) -> tuple[int, int]:
    """Serialize local preparers. Commit policy removals before starting any inference."""
    if isinstance(source, Replay) and state.resolve().is_relative_to(source.source):
        raise ValueError("keep private translation state outside the source replay")
    pins = json.loads(LOCK.read_text())["models"]
    selected = {lang: pins[lang]["revision"] for lang in languages}
    state.mkdir(exist_ok=True, parents=True, mode=0o700)
    with (state / "prepare.lock").open("ab") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        rows = Rows(
            [
                row
                for row in source.titles()
                if row.lang in selected and policy.permits(row) and sanitize(row.text) == row.text
            ]
        )
        pending = {(row.lang, row.text): row for row in rows.items}
        cache = state / "drafts.jsonl"
        output = state / "catalogue.json"
        with TemporaryDirectory(dir=state) as work:
            root = Path(work)
            retained = root / "retained.jsonl"
            with retained.open("w", encoding="utf-8") as keep:
                if cache.is_file():
                    with cache.open(encoding="utf-8") as old:
                        for line in old:
                            try:
                                item = json.loads(line)
                                lang, title, model, text = (
                                    item[k] for k in ("language", "title", "model", "text")
                                )
                                if (lang, title) not in pending or selected[lang] != model:
                                    continue
                                if not isinstance(text, str) or item["key"] != review_key(
                                    lang, model, title, text
                                ):
                                    continue
                                item["valid"] = valid_output(title, text)
                            except (ValueError, KeyError, TypeError):
                                continue
                            keep.write(json.dumps(item, ensure_ascii=False) + "\n")
                            del pending[lang, title]
            retained.chmod(0o600)
            os.replace(retained, cache)
            count = catalogue(rows, policy, reviewed_lookup(policy, [cache], review), output)
            if not pending:
                return 0, count
            merged = root / "merged.jsonl"
            missing = Rows(list(pending.values()))
            new_count = 0
            with merged.open("wb") as out:
                out.write(cache.read_bytes())
                for lang in sorted({row.lang for row in missing.items}):
                    drafted = root / (lang + ".jsonl")
                    new_count += draft(missing, policy, models, lang, drafted, None)
                    out.write(drafted.read_bytes())
            merged.chmod(0o600)
            os.replace(merged, cache)
            count = catalogue(rows, policy, reviewed_lookup(policy, [cache], review), output)
            return new_count, count
