"""Three invented headlines for the check that a title's script can overrule its feed's language tag.

The English stream carries an Arabic title, as a real feed sometimes does, so the row must say
"Arabic script" rather than "en". The Serbian title is in Latin script, which that language is also
written in, so it keeps its tag. The English headline is the unremarkable control. Nothing here
is a real headline. Run it from the repository environment:

    uv run python apps/web/e2e/fixtures/script-conflict/generate.py

It writes the immutable objects under live/ and the pointer to now.json, both beside this file.
The browser server copies live/ next to the other fixtures' objects; the test selects now.json.
"""

from datetime import UTC, datetime
from pathlib import Path

from gdelt import Stream, parse_gkg
from worker import dataplane, lake
from worker.dataplane import DataPlane, Interval
from worker.ledger.keys import lake_keys
from worker.store import MemoryStore

STAMP = datetime(2026, 11, 30, 0, 0, tzinfo=UTC)
ROOT = Path(__file__).resolve().parent

# Each invented event is distinct so these remain distinct stories after grouping.
HEADLINES = [
    ("eng", "The river ferry returns to its summer timetable"),
    ("eng", "البلدة تفتتح حديقة للقراءة قرب النهر"),
    ("srp", "Opština otvara novu biblioteku pored reke"),
]


def source_row(number: int, code: str, title: str) -> bytes:
    translated = code != "eng"
    fields = [""] * 27
    fields[0] = f"20261130000000-{'T' if translated else ''}{number}"
    fields[1] = "20261130000000"
    fields[2] = "1"
    fields[3] = f"desk-{number}.example"
    fields[4] = f"https://desk-{number}.example/local/{number}"
    fields[10] = "4#Test locality#XX#XX01##20#30#101#1"
    if translated:
        fields[25] = f"srclc:{code};eng:fixture"
    fields[26] = f"<PAGE_TITLE>{title}</PAGE_TITLE>"
    return "\t".join(fields).encode()


def main() -> None:
    store = MemoryStore()
    intervals = []
    for stream in Stream:
        rows = [
            source_row(i, code, title)
            for i, (code, title) in enumerate(HEADLINES, start=1)
            if (code == "eng") == (stream == Stream.ENGLISH)
        ]
        parsed = parse_gkg(b"\n".join(rows) + b"\n")
        assert len(parsed.rows) == len(rows)
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = lake_keys(stream, STAMP, facts, display)
        store.put(facts_key, facts)
        store.put(display_key, display)
        intervals.append(Interval(stream, STAMP, facts_key, STAMP))
    plane = DataPlane(dataplane.lake_reader(store.get)).plan(
        seq=1, now=STAMP, ready=intervals, published=[]
    )
    for key, data in [(p.key, p.data) for p in plane.puts] + [(dataplane.NOW_KEY, plane.now)]:
        file = ROOT / key.removeprefix("cdn/")
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_bytes(data)


if __name__ == "__main__":
    main()
