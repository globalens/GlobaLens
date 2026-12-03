"""Build the tiny frozen site data plane with the publisher from PR #16 and invented rows."""

from datetime import UTC, datetime
from pathlib import Path

from gdelt import Stream, parse_gkg
from worker import dataplane, lake
from worker.dataplane import DataPlane, Interval
from worker.ledger.keys import lake_keys
from worker.store import MemoryStore

STAMP = datetime(2026, 11, 30, 0, 0, tzinfo=UTC)
ROOT = Path(__file__).resolve().parent


def row(number: int, outlet: str, title: str, place: str) -> bytes:
    fields = [""] * 27
    fields[0] = f"20261130000000-{number}"
    fields[1] = "20261130000000"
    fields[2] = "1"
    fields[3] = outlet
    fields[4] = f"https://{outlet}/example/{number}"
    fields[10] = place
    fields[26] = f"<PAGE_TITLE>{title}</PAGE_TITLE>"
    return "\t".join(fields).encode()


def main() -> None:
    city = "4#Test locality#XX#XX01##20#30#101#1"
    country = "1#Test country#XX#XX##20#30#XX#1"
    rows = [
        row(1, "first.example", "Synthetic city dispatch", city),
        row(2, "second.example", "Synthetic city dispatch", city),
        row(3, "third.example", "Synthetic country dispatch", country),
    ]
    parsed = parse_gkg(b"\n".join(rows) + b"\n")
    assert len(parsed.rows) == len(rows)
    facts, display = lake.build(parsed.rows, parsed.stats)
    facts_key, display_key = lake_keys(Stream.ENGLISH, STAMP, facts, display)
    store = MemoryStore()
    store.put(facts_key, facts)
    store.put(display_key, display)
    plan = DataPlane(dataplane.lake_reader(store.get)).plan(
        seq=1, now=STAMP, ready=[Interval(Stream.ENGLISH, STAMP, facts_key, STAMP)], published=[]
    )
    for key, data in [(p.key, p.data) for p in plan.puts] + [(dataplane.NOW_KEY, plan.now)]:
        dest = ROOT / key.removeprefix("cdn/")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)


if __name__ == "__main__":
    main()
