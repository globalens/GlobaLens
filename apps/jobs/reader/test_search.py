import json
from pathlib import Path

import pytest

from apps.jobs.reader.search import CHUNK, bucket, build_search, headline_words, square

FIXTURE = Path(__file__).resolve().parents[2] / "web/e2e/fixtures/lens-feed"
WORDS = Path(__file__).resolve().parents[3] / "tests/fixtures/search-words.json"


def test_search_builds_from_the_published_manifest_and_leaves_the_source_alone(tmp_path: Path):
    pointer = (FIXTURE / "now.json").read_bytes()
    directory = build_search(FIXTURE, tmp_path)
    assert (FIXTURE / "now.json").read_bytes() == pointer
    doc = json.loads((tmp_path / "now.json").read_bytes())
    assert doc["reader_search"] == directory.relative_to(tmp_path).as_posix() + "/"
    assert build_search(FIXTURE, tmp_path) == directory


def lookup(directory: Path, word: str) -> list[tuple[int, list[object]]]:
    ids = json.loads((directory / f"terms-{bucket(word)}.json").read_bytes()).get(word, [])
    rows = {
        n: json.loads((directory / f"rows-{n}.json").read_bytes())
        for n in {i // CHUNK for i in ids}
    }
    return [(i, rows[i // CHUNK][i % CHUNK]) for i in ids]


def test_the_index_holds_the_headlines_of_towns_and_those_that_name_only_a_country(tmp_path: Path):
    directory = build_search(FIXTURE, tmp_path)
    places = json.loads((directory / "places.json").read_bytes())
    found = lookup(directory, "dispatch")
    titles = {str(row[0]) for _, row in found}
    assert {"Synthetic city dispatch", "Synthetic country dispatch"} <= titles
    in_squares = sum(places["squares"][1::2])
    ends: list[int] = []
    for _, _, count, _ in places["areas"]:
        ends.append((ends[-1] if ends else in_squares) + count)
    for number, row in found:
        if isinstance(row[3], list):
            assert number < in_squares
            start = 0
            for at, count in zip(places["squares"][::2], places["squares"][1::2], strict=True):
                if start <= number < start + count:
                    assert square(*row[3]) == at
                start += count
        else:
            assert isinstance(row[3], int)
            assert ends[row[3]] - places["areas"][row[3]][2] <= number < ends[row[3]]


def test_a_word_lists_its_newest_headlines_first(tmp_path: Path):
    found = lookup(build_search(FIXTURE, tmp_path), "synthetic")
    newest = [max((r[0], r[1]) for r in row[4]) for _, row in found]  # type: ignore[union-attr,index]
    assert len(newest) == 2
    assert newest == sorted(newest, reverse=True)


@pytest.mark.parametrize("case", json.loads(WORDS.read_text())["cases"], ids=lambda c: c["topic"])
def test_a_headline_is_filed_under_the_words_that_find_it(case: dict[str, str | bool]):
    # What a search asks for is topic.ts's half of the rule. Its words, as this side writes them:
    asked = str(case["topic"])
    title = headline_words(str(case["title"]))
    assert (bool(case["asks"]) and set(case["asks"]) <= title) is case["found"], (asked, title)  # type: ignore[arg-type]


def test_squares():
    assert square(32767, 0, 0) == 90 * 360 + 180
    assert square(0, 0, 32767) == 179 * 360 + 180
    assert square(-32767, 0, 0) in {90 * 360, 90 * 360 + 359}
