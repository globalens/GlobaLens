"""A synthetic, multilingual issue for the newspaper's screenshot and keyboard checks."""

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
    ("eng", "The old harbor library opens its reading room after the winter flood"),
    ("ara", "البلدة تفتتح حديقة للقراءة قرب النهر"),
    ("hin", "स्थानीय स्कूल ने बच्चों के लिए विज्ञान मेले की घोषणा की"),
    ("tha", "เทศบาลเปิดทางเดินเลียบแม่น้ำให้ประชาชน"),
    ("jpn", "市民劇場で子どもたちが新しい演目を披露"),
    ("heb", "הספרייה מזמינה את הקהילה לערב שירה"),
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
