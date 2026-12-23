"""Create a portable, offline review sheet. Its exported decisions contain hashes only."""

import argparse
import base64
import hashlib
import json
from collections import defaultdict
from pathlib import Path

from gdelt.lang import LANGS

from .pipeline import headline_key


def report(drafts: list[Path], destination: Path, per_language: int) -> None:
    if per_language < 1:
        raise ValueError("provide a positive review sample size")
    directions = {lang.tag: lang.direction for lang in LANGS}
    groups: dict[str, dict[str, dict[str, str]]] = defaultdict(dict)
    for file in drafts:
        with file.open(encoding="utf-8") as handle:
            for line in handle:
                item = json.loads(line)
                # Stable random order is fixed by input identity rather than output quality.
                sample = hashlib.sha256(
                    json.dumps([item["language"], item["model"], item["title"]]).encode()
                ).hexdigest()
                groups[item["language"]][sample] = {
                    k: item[k] for k in ("language", "model", "title", "text", "key", "valid")
                }
                groups[item["language"]][sample] |= {
                    "direction": directions[item["language"]],
                    "headline": headline_key(item["language"], item["model"], item["title"]),
                }
    rows = [
        pairs[key] for _, pairs in sorted(groups.items()) for key in sorted(pairs)[:per_language]
    ]
    script = Path(__file__).with_name("review.js").read_text()
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    # This block is inert application/json. Escaping '<' also protects the raw-text end tag.
    data = json.dumps(rows, ensure_ascii=True).replace("<", "\\u003c")
    document = Path(__file__).with_name("review.html").read_text()
    document = document.replace("SCRIPT_DIGEST", digest).replace("SCRIPT_CONTENT", script)
    destination.write_text(document.replace("PRIVATE_SAMPLE", data), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--drafts", type=Path, nargs="+", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--per-language", type=int, default=40)
    args = parser.parse_args()
    report(args.drafts, args.out, args.per_language)
