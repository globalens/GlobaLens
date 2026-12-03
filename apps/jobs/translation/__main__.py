"""Draft English lines offline and publish approved results to a private replay."""

import argparse
import json
import os
import subprocess
from collections import defaultdict
from datetime import UTC, datetime
from itertools import batched
from pathlib import Path
from tempfile import NamedTemporaryFile

from glcore.untrusted import sanitize

from .gloss import Assessment, review_key, valid_output
from .install import LOCK
from .policy import Policies
from .replay import Replay, Title
from .shard import Gloss

ENGINE = Path(__file__).with_name("translate.mjs")


def draft(
    replay: Replay,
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
        for title in replay.titles()
        if title
        and title.lang == lang
        and policy.permits(title)
        and sanitize(title.text) == title.text
    }
    ordered = sorted(titles, key=lambda text: review_key(lang, model, text, ""))
    if limit is not None:
        ordered = ordered[:limit]
    batches = [list(batch) for batch in batched(ordered, 32, strict=False)]
    request = "".join(json.dumps(batch, ensure_ascii=False) + "\n" for batch in batches)
    if destination.resolve().is_relative_to(replay.source):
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


def approved(
    drafts: list[Path], exact: set[str], assessments: dict[str, Assessment]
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
                rough = None
                if lang in assessments:
                    rough = assessments[lang].rough_for(model)
                elif review_key(lang, model, title, text) in exact:
                    rough = False
                if rough is not None:
                    result[lang][title] = Gloss(text, model, rough)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--policies", required=True, type=Path)
    subs = parser.add_subparsers(dest="action", required=True)
    drafts = subs.add_parser("draft")
    drafts.add_argument("--models", type=Path, required=True)
    drafts.add_argument("--language", choices=json.loads(LOCK.read_text())["models"], required=True)
    drafts.add_argument("--out", type=Path, required=True)
    drafts.add_argument("--limit", type=int)
    publish = subs.add_parser("publish")
    publish.add_argument("--drafts", nargs="+", type=Path, required=True)
    publish.add_argument("--review", type=Path, required=True)
    publish.add_argument("--destination", type=Path, required=True)
    args = parser.parse_args()
    policy = Policies(args.policies, datetime.now(UTC).date())
    replay = Replay(args.source)
    if args.action == "draft":
        if args.limit is not None and args.limit <= 0:
            parser.error("--limit must be positive")
        count = draft(replay, policy, args.models, args.language, args.out, args.limit)
        print(f"Drafted {count} distinct eligible titles")
        return
    review = json.loads(args.review.read_text())
    assessments = {
        lang: Assessment(**study) for lang, study in review.get("assessments", {}).items()
    }
    glosses = approved(args.drafts, set(review.get("reviewed_outputs", [])), assessments)

    def lookup(title: Title) -> Gloss | None:
        if not policy.permits(title):
            return None
        return glosses.get(title.lang, {}).get(title.text)

    count = replay.publish(args.destination, lookup)
    print(f"Published {count} eligible reviewed translations across the frozen title shards")


if __name__ == "__main__":
    main()
