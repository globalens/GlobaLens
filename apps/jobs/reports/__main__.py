"""Run one bounded role in the paid node's protected daily report job."""

import argparse
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

from .. import stats
from ..cost.report import build_report, read_input
from .contract import MAX_BODY
from .delivery import Candidate, deliver, temporary_client
from .guard import eligible

ROOT = Path(__file__).resolve().parents[3]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("role", choices=["generate", "deliver", "observe"])
    parser.add_argument("kind", nargs="?", choices=["cost", "stats"])
    args = parser.parse_args()
    if (args.role == "observe") != (args.kind is None):
        parser.error("choose cost or stats for report generation and delivery")
    try:
        source = eligible()
        now = datetime.now(UTC).replace(microsecond=0)
        if args.role == "observe":
            from ..cost.r2_analytics import cloudflare_query, record_observation

            token = Path("/run/secrets/r2_analytics_token").read_text(encoding="ascii").strip()
            result = record_observation(
                Path("/data/report-state/analytics.json"),
                cloudflare_query(token),
                os.environ["GL_R2_ACCOUNT_ID"],
                now,
            )
            if result["state"] != "available" and now.day != 1:
                raise ValueError("analytics unavailable")
        elif args.role == "deliver":
            data = sys.stdin.buffer.read(MAX_BODY + 1)
            if len(data) > MAX_BODY:
                raise ValueError("oversized queue entry")
            candidate = Candidate.parse(args.kind, json.loads(data))
            if candidate.generated > now:
                raise ValueError("future report")
            client = temporary_client(
                os.environ["GL_R2_ACCOUNT_ID"], Path("/run/secrets/report_session")
            )
            deliver(args.kind, candidate, client)
        else:
            if args.kind == "cost":
                try:
                    evidence = read_input(Path("/data/report-input/cost.json"))
                except FileNotFoundError:
                    evidence = dict[str, object]()
                body = build_report(
                    evidence, read_input(ROOT / "metrics/one-offs.json"), now.date()
                )
            else:
                end = (now - stats.DAY).replace(minute=now.minute // 15 * 15, second=0)
                body = stats.report(end - stats.WEEK, end, now)
            sys.stdout.buffer.write(Candidate(source, now, body).envelope())
    except Exception:
        # Inputs, database errors, SDK messages and credential paths stay out of logs.
        parser.exit(1, f"{args.role} {args.kind or 'analytics'} unavailable.\n")


if __name__ == "__main__":
    main()
