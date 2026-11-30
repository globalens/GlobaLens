"""Build the public cost.json from month-to-date, project-only provider evidence."""

import argparse
import json
import os
import tempfile
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, TypeGuard

CHARGES = ("node", "domain", "r2")
USAGE = ("storage_milli_gb_month", "class_a", "class_b")
ONE_OFF = ("drill", "evaluation", "launch", "backfill")
LIMIT = 10**12


def day(value: object) -> date:
    if not isinstance(value, str):
        raise ValueError("invalid date")
    parsed = date.fromisoformat(value)
    if parsed.isoformat() != value:
        raise ValueError("invalid date")
    return parsed


def amount(value: object, *, signed: bool = False) -> int:
    if type(value) is not int or not (-LIMIT if signed else 0) <= value <= LIMIT:
        raise ValueError("invalid aggregate")
    return value


def is_record(value: object) -> TypeGuard[dict[str, object]]:
    return isinstance(value, dict)


def is_list(value: object) -> TypeGuard[list[object]]:
    return isinstance(value, list)


def columns(
    evidence: dict[str, object], key: str, names: tuple[str, ...], *, signed: bool = False
) -> dict[str, int | None]:
    source = evidence.get(key, {})
    if not is_record(source) or set(source) - set(names):
        raise ValueError("unrecognized aggregate")
    return {
        name: None if source.get(name) is None else amount(source[name], signed=signed)
        for name in names
    }


def build_report(evidence: object, ledger: object, today: date) -> dict[str, Any]:
    month = today.isoformat()[:7]
    if not is_record(evidence) or not is_list(ledger):
        raise ValueError("invalid inputs")
    through = None
    if evidence:
        cutoff = day(evidence.get("through"))
        if cutoff > today or evidence.get("currency") != "USD":
            raise ValueError("invalid cutoff or currency")
        if cutoff.isoformat()[:7] == month:
            through = cutoff.isoformat()
        else:
            evidence = dict[str, object]()

    one_off: dict[str, int] = {}
    for entry in ledger:
        if not is_record(entry):
            raise ValueError("invalid ledger entry")
        when = day(entry.get("day"))
        category = entry.get("category")
        if not isinstance(category, str) or category not in ONE_OFF or when > today:
            raise ValueError("invalid ledger entry")
        cents = amount(entry.get("usd_cents"), signed=True)
        if when.isoformat()[:7] == month:
            one_off[category] = amount(one_off.get(category, 0) + cents, signed=True)

    return {
        "v": 1,
        "month": month,
        "through": through,
        "ledger_through": today.isoformat(),
        "charges_cents": columns(evidence, "charges_cents", CHARGES, signed=True),
        "usage": columns(evidence, "usage", USAGE),
        "one_off_cents": one_off,
    }


def read_input(path: Path) -> object:
    with path.open("rb") as stream:
        data = stream.read(1_048_577)
    if len(data) > 1_048_576:
        raise ValueError("oversize input")
    return json.loads(data)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", type=Path, help="private, project-only MTD aggregates in USD")
    parser.add_argument("--ledger", type=Path, default=Path("metrics/one-offs.json"))
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--day", type=day, default=datetime.now(UTC).date(), help="UTC report day")
    args = parser.parse_args()
    try:
        evidence: object = read_input(args.evidence) if args.evidence else dict[str, object]()
        report = build_report(evidence, read_input(args.ledger), args.day)
        data = json.dumps(report, sort_keys=True, separators=(",", ":")) + "\n"
        output: Path = args.output
        output.parent.mkdir(exist_ok=True, parents=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=output.parent, delete=False) as temp:
            path = Path(temp.name)
            try:
                temp.write(data)
                temp.close()
                os.replace(path, output)
            finally:
                path.unlink(missing_ok=True)
    except (ValueError, OSError, TypeError, RecursionError):
        parser.exit(1, "Cost report failed. Check private inputs and output locally.\n")


if __name__ == "__main__":
    main()
