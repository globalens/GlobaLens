"""A list long enough to scroll, and the update that arrives while someone reads it.

This writes 60 invented headlines near the synthetic city at 30° E, 20° N through the publisher,
then a second pass that adds four reports collected 15 minutes later: three in the same place and
one on the other side of the globe. Nothing here is a real headline.

The browser server runs it into each run's temporary data directory, so no shard is committed:

    uv run --no-sync python apps/web/e2e/fixtures/moving-list/generate.py <data-dir>

The immutable objects go under live/ and the pointers to moving-list/first.json and next.json.
"""

import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from gdelt import Stream, parse_gkg
from worker import dataplane, lake
from worker.dataplane import DataPlane, Interval
from worker.ledger.keys import lake_keys
from worker.store import MemoryStore

FIRST = datetime(2026, 11, 30, 0, 0, tzinfo=UTC)
NEXT = FIRST + timedelta(minutes=15)
HERE = "4#Test locality#XX#XX01##20#30#101#1"
FAR = "4#Far locality#XX#XX02##-20#-150#102#1"


def source_row(stamp: datetime, number: int, title: str, place: str) -> bytes:
    fields = [""] * 27
    fields[0] = f"{stamp:%Y%m%d%H%M%S}-{number}"
    fields[1] = f"{stamp:%Y%m%d%H%M%S}"
    fields[2] = "1"
    fields[3] = f"desk-{number}.example"
    fields[4] = f"https://desk-{number}.example/moving/{number}"
    fields[10] = place
    fields[26] = f"<PAGE_TITLE>{title}</PAGE_TITLE>"
    return "\t".join(fields).encode()


def main(out: Path) -> None:
    first = [source_row(FIRST, n, f"Synthetic dispatch number {n}", HERE) for n in range(1, 61)]
    later = [source_row(NEXT, n, f"Synthetic late dispatch {n}", HERE) for n in range(1, 4)]
    later.append(source_row(NEXT, 4, "Synthetic far dispatch", FAR))
    store = MemoryStore()
    intervals = []
    for stamp, lines in ((FIRST, first), (NEXT, later)):
        parsed = parse_gkg(b"\n".join(lines) + b"\n")
        assert len(parsed.rows) == len(lines)
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = lake_keys(Stream.ENGLISH, stamp, facts, display)
        store.put(facts_key, facts)
        store.put(display_key, display)
        intervals.append(Interval(Stream.ENGLISH, stamp, facts_key, stamp))
    plane = DataPlane(dataplane.lake_reader(store.get))
    for seq, name in ((1, "first"), (2, "next")):
        plan = plane.plan(
            seq=seq, now=intervals[seq - 1].stamp, ready=intervals[:seq], published=[]
        )
        for key, data in [(p.key, p.data) for p in plan.puts]:
            file = out / key.removeprefix("cdn/")
            file.parent.mkdir(exist_ok=True, parents=True)
            file.write_bytes(data)
        pointer = out / "moving-list" / f"{name}.json"
        pointer.parent.mkdir(exist_ok=True, parents=True)
        pointer.write_bytes(plan.now)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
