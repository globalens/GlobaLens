"""A list long enough to scroll, and the update that arrives while someone reads it.

This writes 60 invented headlines near the synthetic city at 30° E, 20° N through the publisher,
then a second pass that adds four reports collected 15 minutes later: three in the same place and
one on the other side of the globe. Nothing here is a real headline.

The browser server runs it into each run's temporary data directory, so no shard is committed:

    uv run --no-sync python apps/web/e2e/fixtures/moving-list/generate.py <data-dir>

The immutable objects go under live/ and the pointers to moving-list/first.json and next.json.
Three more pointers use the same place: two-hours.json, whose window needs an older hour's file,
foreign.json, sixty invented Spanish headlines, and older.json, whose older hour gives the list two
more pages.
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
EARLIER = FIRST - timedelta(hours=2)
HERE = "4#Test locality#XX#XX01##20#30#101#1"
FAR = "4#Far locality#XX#XX02##-20#-150#102#1"


def source_row(
    stamp: datetime,
    number: int,
    title: str,
    place: str,
    code: str | None = None,
    desk: str = "desk",
) -> bytes:
    fields = [""] * 27
    fields[0] = f"{stamp:%Y%m%d%H%M%S}-{'T' if code else ''}{number}"
    fields[1] = f"{stamp:%Y%m%d%H%M%S}"
    fields[2] = "1"
    fields[3] = f"{desk}-{number}.example"
    fields[4] = f"https://{desk}-{number}.example/moving/{number}"
    fields[10] = place
    if code:
        fields[25] = f"srclc:{code};eng:fixture"
    fields[26] = f"<PAGE_TITLE>{title}</PAGE_TITLE>"
    return "\t".join(fields).encode()


def main(out: Path) -> None:
    first = [source_row(FIRST, n, f"Synthetic dispatch number {n}", HERE) for n in range(1, 61)]
    later = [source_row(NEXT, n, f"Synthetic late dispatch {n}", HERE) for n in range(1, 4)]
    later.append(source_row(NEXT, 4, "Synthetic far dispatch", FAR))
    earlier = [source_row(EARLIER, 1, "Synthetic earlier dispatch", HERE)]
    foreign = [
        source_row(FIRST, n, f"Titular sintético número {n}", HERE, "spa") for n in range(1, 61)
    ]
    # Stories that two outlets carry, copies of three headlines on the first page, and single ones.
    # Sorted with the newer hour, the first two kinds would stand at the top of the list.
    before = [
        *(
            source_row(EARLIER, half + n, f"Synthetic shared story {n}", HERE, desk="wire")
            for half in (0, 100)
            for n in range(1, 21)
        ),
        *(
            source_row(EARLIER, 200 + n, f"Synthetic dispatch number {n}", HERE, desk="copy")
            for n in (1, 30, 60)
        ),
        *(
            source_row(EARLIER, 300 + n, f"Synthetic older dispatch {n}", HERE, desk="old")
            for n in range(1, 61)
        ),
    ]
    store = MemoryStore()
    intervals = []
    for stream, stamp, lines in (
        (Stream.ENGLISH, FIRST, first),
        (Stream.ENGLISH, NEXT, later),
        (Stream.ENGLISH, EARLIER, earlier),
        (Stream.TRANSLATED, FIRST, foreign),
        (Stream.ENGLISH, EARLIER, before),
    ):
        parsed = parse_gkg(b"\n".join(lines) + b"\n")
        assert len(parsed.rows) == len(lines)
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = lake_keys(stream, stamp, facts, display)
        store.put(facts_key, facts)
        store.put(display_key, display)
        intervals.append(Interval(stream, stamp, facts_key, stamp))
    plane = DataPlane(dataplane.lake_reader(store.get))
    base, update, older, spanish, long = intervals
    for seq, name, ready in (
        (1, "first", [base]),
        (2, "next", [base, update]),
        (3, "two-hours", [older, base]),
        (4, "foreign", [spanish]),
        (5, "older", [long, base]),
    ):
        plan = plane.plan(seq=seq, now=ready[-1].stamp, ready=ready, published=[])
        for key, data in [(p.key, p.data) for p in plan.puts]:
            file = out / key.removeprefix("cdn/")
            file.parent.mkdir(exist_ok=True, parents=True)
            file.write_bytes(data)
        pointer = out / "moving-list" / f"{name}.json"
        pointer.parent.mkdir(exist_ok=True, parents=True)
        pointer.write_bytes(plan.now)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
