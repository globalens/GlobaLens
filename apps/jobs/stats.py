"""Print a public, aggregate-only ledger report for a mature UTC stamp grid."""

import argparse
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, LiteralString, cast

import psycopg

QUERY = Path(__file__).resolve().parents[2] / "db/reports/stats.sql"
WEEK = timedelta(days=7)
DAY = timedelta(days=1)


def timestamp(value: str) -> datetime:
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None or result.microsecond:
        raise ValueError("expected a timezone and whole seconds")
    return result.astimezone(UTC)


def iso(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def report(start: datetime, end: datetime, as_of: datetime) -> dict[str, Any]:
    if (
        not timedelta(0) < end - start <= WEEK
        or end > as_of - DAY
        or any(t.minute % 15 or t.second or t.microsecond for t in (start, end))
    ):
        raise ValueError("expected a mature 15-minute UTC grid of at most seven days")
    # Explicit user takes precedence over PGUSER. libpq can read mounted credentials via PGPASSFILE.
    with psycopg.connect(
        user="readonly",
        connect_timeout=5,
        options="-c default_transaction_read_only=on -c timezone=UTC -c statement_timeout=15000",
    ) as conn:
        row = conn.execute(
            cast("LiteralString", QUERY.read_text()), {"start": start, "end": end, "as_of": as_of}
        ).fetchone()
    if row is None:
        raise ValueError("no report")
    return {"v": 1, "generated_at": iso(as_of), "start": iso(start), "end": iso(end), **row[0]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=timestamp)
    parser.add_argument("--end", type=timestamp)
    parser.add_argument("--as-of", type=timestamp)
    args = parser.parse_args()
    now = datetime.now(UTC).replace(microsecond=0)
    as_of: datetime = args.as_of or now
    if as_of > now or (args.start is None) != (args.end is None):
        parser.exit(1, "Use a past cutoff and supply both bounds or neither.\n")
    end: datetime = args.end or (as_of - DAY).replace(minute=as_of.minute // 15 * 15, second=0)
    start: datetime = args.start or end - WEEK
    try:
        result = report(start, end, as_of)
    except (OSError, ValueError, psycopg.Error):
        parser.exit(1, "Operational figures unavailable. Check the local reporting job.\n")
    print(json.dumps(result, sort_keys=True, separators=(",", ":")))


if __name__ == "__main__":
    main()
