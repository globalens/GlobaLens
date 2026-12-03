"""Check or regenerate only the measured status table in the project README."""

import argparse
import hashlib
import json
import re
import stat
import sys
import tempfile
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import cast

import yaml

ROOT = Path(__file__).resolve().parents[1]
BEGIN = "<!-- claims:begin -->"
END = "<!-- claims:end -->"
SOURCES = {"production": "Real input", "synthetic": "Synthetic input"}


def cell(value: object) -> str:
    """Claim labels and units are single-line plain text in a GitHub Markdown table."""
    if (
        not isinstance(value, str)
        or not value.strip()
        or re.search(r"[\x00-\x1f|<>\[\]\\`]", value)
    ):
        raise ValueError("invalid table text")
    return value


def render(readme: str, selections: object, ledger: str) -> str:
    lines = readme.splitlines(keepends=True)
    starts = [i for i, line in enumerate(lines) if line.rstrip("\r\n") == BEGIN]
    ends = [i for i, line in enumerate(lines) if line.rstrip("\r\n") == END]
    if len(starts) != 1 or len(ends) != 1 or starts[0] >= ends[0]:
        raise ValueError("expected one ordered pair of README claim markers")
    if not isinstance(selections, list) or not selections:
        raise ValueError("expected a nonempty list of claims")

    receipts: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for number, line in enumerate(ledger.splitlines(), start=1):
        receipts[hashlib.sha256(line.encode()).hexdigest()].append((number, line))
    rows = ["| Measure | Recorded value | Measurement conditions |", "|---|---:|---|"]
    selected: set[str] = set()
    for raw in cast("list[object]", selections):
        if not isinstance(raw, dict):
            raise ValueError("invalid claim selection")
        claim = cast("dict[str, object]", raw)
        if set(claim) != {"receipt", "metric", "measure", "scope"}:
            raise ValueError("invalid claim fields")
        fingerprint = cell(claim["receipt"])
        matches = receipts.get(fingerprint, [])
        if len(matches) != 1 or fingerprint in selected:
            raise ValueError("missing, ambiguous or repeated claim receipt")
        selected.add(fingerprint)
        number, line = matches[0]
        record: object = json.loads(line, parse_float=Decimal)
        if not isinstance(record, dict):
            raise ValueError("invalid ledger receipt")
        result = cast("dict[str, object]", record)
        if result.get("metric") != cell(claim["metric"]) or result.get("label") != "measured":
            raise ValueError("expected a measured receipt for the selected metric")
        if any(
            not isinstance(result.get(field), str) or not result.get(field)
            for field in ("commit", "dataset_version", "script", "ts")
        ):
            raise ValueError("receipt lacks the measured build, dataset, script or time")
        source = result.get("source")
        if not isinstance(source, str) or source not in SOURCES:
            raise ValueError("missing input source")
        value = result.get("value")
        if type(value) is int:
            numeric = format(value, ",d")
        elif isinstance(value, Decimal) and value.is_finite():
            numeric = format(value, ",f")
        else:
            raise ValueError("expected a finite numeric measurement")
        link = f"[{numeric} {cell(result.get('unit'))}](metrics/ledger.jsonl#L{number})"
        rows.append(
            f"| {cell(claim['measure'])} | {link} | {SOURCES[source]} · {cell(claim['scope'])} |"
        )

    newline = "\r\n" if lines[starts[0]].endswith("\r\n") else "\n"
    return (
        "".join(lines[: starts[0] + 1])
        + newline.join(["", *rows, "", ""])
        + "".join(lines[ends[0] :])
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="update the generated table")
    args = parser.parse_args()
    target = ROOT / "README.md"
    try:
        current = target.read_bytes().decode("utf-8")
        updated = render(
            current,
            yaml.safe_load((ROOT / "metrics/claims.yml").read_text()),
            (ROOT / "metrics/ledger.jsonl").read_text(),
        )
    except (OSError, ValueError, yaml.YAMLError) as exc:
        print(f"Cannot generate README claims: {exc}", file=sys.stderr)
        return 1
    if current != updated:
        if not args.write:
            print(
                "README claims differ. Run uv run python metrics/readme.py --write.",
                file=sys.stderr,
            )
            return 1
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temporary:
            replacement = Path(temporary.name)
            try:
                temporary.write(updated.encode("utf-8"))
                temporary.close()
                replacement.chmod(stat.S_IMODE(target.stat().st_mode))
                replacement.replace(target)
            finally:
                replacement.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
