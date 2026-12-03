"""Prepare offline English lines and publish reviewed results to a private replay."""

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

from .input import LakeIntervals
from .install import LOCK
from .pipeline import catalogue, draft, reviewed_lookup
from .policy import Policies
from .prepare import prepare
from .replay import Replay


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument("--source", type=Path, help="frozen CDN root")
    inputs.add_argument(
        "--interval",
        type=Path,
        action="append",
        help="loaded facts file in a local lake (repeatable)",
    )
    parser.add_argument("--policies", required=True, type=Path)
    subs = parser.add_subparsers(dest="action", required=True)
    drafts = subs.add_parser("draft")
    drafts.add_argument("--models", type=Path, required=True)
    drafts.add_argument("--language", choices=json.loads(LOCK.read_text())["models"], required=True)
    drafts.add_argument("--out", type=Path, required=True)
    drafts.add_argument("--limit", type=int)
    prepare_job = subs.add_parser(
        "prepare", help="refresh local drafts and the publisher catalogue"
    )
    prepare_job.add_argument("--models", type=Path, required=True)
    prepare_job.add_argument(
        "--languages", nargs="+", choices=json.loads(LOCK.read_text())["models"], required=True
    )
    prepare_job.add_argument("--state", type=Path, required=True)
    prepare_job.add_argument("--review", type=Path, required=True)
    publish = subs.add_parser("publish")
    catalog = subs.add_parser(
        "catalogue", help="prepare the read-only catalogue for worker publish"
    )
    catalog.add_argument("--out", type=Path, required=True)
    for target in (publish, catalog):
        target.add_argument("--drafts", nargs="+", type=Path, required=True)
        target.add_argument("--review", type=Path, required=True)
    publish.add_argument("--destination", type=Path, required=True)
    args = parser.parse_args()
    policy = Policies(args.policies, datetime.now(UTC).date())
    source = Replay(args.source) if args.source else LakeIntervals(args.interval)
    if args.action == "draft":
        if args.limit is not None and args.limit <= 0:
            parser.error("--limit must be positive")
        count = draft(source, policy, args.models, args.language, args.out, args.limit)
        print(f"Drafted {count} distinct eligible titles")
        return
    if args.action == "prepare":
        count, rows = prepare(source, policy, args.models, args.languages, args.state, args.review)
        print(
            f"Drafted {count} new translations; prepared {rows} eligible URL-specific translations"
        )
        return
    lookup = reviewed_lookup(policy, args.drafts, args.review)
    if args.action == "catalogue":
        count = catalogue(source, policy, lookup, args.out)
        print(f"Prepared {count} eligible URL-specific translations")
        return
    if not isinstance(source, Replay):
        parser.error("publish requires a frozen --source CDN; use catalogue with --interval")
    count = source.publish(args.destination, lookup)
    print(f"Published {count} eligible reviewed translations across the frozen title shards")


if __name__ == "__main__":
    main()
