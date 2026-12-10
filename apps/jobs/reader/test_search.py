import json
from pathlib import Path

from apps.jobs.reader.search import bucket, build_search, tokens

FIXTURE = Path(__file__).resolve().parents[2] / "web/e2e/fixtures/lens-feed"


def test_search_builds_from_the_published_manifest_and_leaves_the_source_alone(tmp_path: Path):
    pointer = (FIXTURE / "now.json").read_bytes()
    directory = build_search(FIXTURE, tmp_path)
    assert (FIXTURE / "now.json").read_bytes() == pointer
    doc = json.loads((tmp_path / "now.json").read_bytes())
    assert doc["reader_search"] == directory.relative_to(tmp_path).as_posix() + "/"
    posting = json.loads((directory / f"terms-{bucket('dispatch')}.json").read_bytes())
    ids = posting["dispatch"]
    rows = json.loads((directory / "rows-0.json").read_bytes())
    assert len(ids) == 1
    assert rows[ids[0]]["title"] == "Synthetic city dispatch"
    assert rows[ids[0]]["latitude"] is not None
    assert all(r["title"] != "Synthetic country dispatch" for r in rows)
    assert build_search(FIXTURE, tmp_path) == directory


def test_keyword_folding_and_cjk_pairs():
    assert set(tokens("Café: 市民大会")) == {"cafe", "市民", "民大", "大会"}
