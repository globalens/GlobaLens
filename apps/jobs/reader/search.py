"""Build the search over every headline of a static, private reader edition.

Read only immutable objects reachable from now.json. Output is reader display data and must
follow the same access and retention rules as its title shards.

One lookup answers for a ring on the map, for a country or a state, and for the whole world:

    terms-N.json   word -> the numbers of the headlines that have it, newest first
    places.json    which headlines lie where. They are numbered by one-degree square, and after the
                   squares by the country or state that a headline names when it names no town
    rows-N.json    the headlines themselves, 64 to a file

So a list of numbers can be cut down to a ring before any headline is read, and the headlines of
one place share a few files.

`headline_words` and apps/web/src/reader/topic.ts hold the same rule for what counts as a word.
tests/fixtures/search-words.json tests both.
"""

import argparse
import json
import math
import re
import sys
import tempfile
import unicodedata
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

from worker import shards
from worker.dataplane import is_content_key
from worker.manifest import Points, TitleIndex, read_hour_manifest, read_now, read_pass_manifest
from worker.manifest import read_title_index as parse_title_index

VERSION = 3
CHUNK = 64
PARTS = 1024
AREA_NAMES = Path(__file__).with_name("area-names.json")

# --- Words --------------------------------------------------------------------------------------


def _ranges(kept: str) -> str:
    """The characters whose Unicode category starts with one of these letters, for a pattern."""
    found: list[str] = []
    start = None
    for code in range(sys.maxunicode + 2):
        inside = code <= sys.maxunicode and unicodedata.category(chr(code))[0] in kept
        if inside and start is None:
            start = code
        elif not inside and start is not None:
            found.append(f"\\U{start:08x}-\\U{code - 1:08x}")
            start = None
    return "".join(found)


# These are written without spaces between words, or, as Korean, with "at" and "of" joined to the
# word. Han, kana and Hangul have thousands of letters, so two in a row say enough. Thai, Lao,
# Burmese and Khmer have few, so there it takes three.
_HAN = (
    r"\u3005\u3007\u3041-\u3096\u3099-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff"
    r"\U00020000-\U0003ffff"
    r"\u1100-\u115e\u1161-\u11ff\ua960-\ua97c\uac00-\ud7a3\ud7b0-\ud7fb"
)
_THAI = r"\u0e01-\u0e4e\u0e81-\u0ece\u1000-\u103f\u1050-\u109f\u1780-\u17d3"
_WORDS = re.compile(rf"([{_HAN}]+)|([{_THAI}]+)|((?:(?![{_HAN}{_THAI}])[{_ranges('LMN')}])+)")
# "U.S.", "D.C." and "भा.ज.पा." are one word, written without the dots. The letters touch, and a
# word that follows directly is a name of its own: "A.I.Matics". Thai dates and the like, "พ.ย.",
# stay two letters, because writing without spaces would hold the joined ones inside other words.
_LETTER = rf"(?![{_HAN}{_THAI}])[{_ranges('L')}][{_ranges('M')}]*"
_INITIALS = re.compile(
    rf"(?<![{_ranges('LMN')}]){_LETTER}(?:\.{_LETTER})+(?!\.?[{_ranges('LMN')}])"
)
# Accents that writers leave out, or that capitals never carry, count nowhere: Greek accents, Hebrew
# and Arabic vowel signs, hamza.
_OPTIONAL = re.compile(r"[\u0370-\u03ff\u1f00-\u1fff\u0590-\u06ff\u0300-\u036f]+")
_LATIN = re.compile(r"[a-z\u00df-\u024f\u1e00-\u1eff][\u0300-\u036f]*")
_SAME = str.maketrans({"ς": "σ", "ё": "е", "ک": "ك", "ی": "ي", "ى": "ي", "ہ": "ه", "\u0640": None})
# Turkish writes "İklim" and "ılık", and elsewhere the same letters are I and i. All four are one.
_DOTTED = re.compile("İ|ı|[Ii]\u0307")
_LETTERS = str.maketrans(
    {"ł": "l", "ø": "o", "đ": "d", "ß": "ss", "æ": "ae", "œ": "oe", "ð": "d", "þ": "th"}
)


def _unmarked(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text)
    return "".join(c for c in decomposed if unicodedata.category(c) != "Mn")


def _optional(match: re.Match[str]) -> str:
    # A mark after a Latin letter is that letter's own accent, and it is decided word by word.
    text = match[0]
    return text if "\u0300" <= text[0] <= "\u036f" else _unmarked(text)


def _bare(word: str) -> str:
    """A word without the accents of its Latin letters."""
    return _LATIN.sub(lambda letter: _unmarked(letter[0]).translate(_LETTERS), word)


# These six are everyday words as well: "un homme", "who", the Italian "ai". Written in capitals or
# with dots they are the abbreviation, filed as a word of its own that keeps its capitals.
_ABBREVIATIONS = frozenset({"AI", "UN", "US", "IT", "WHO", "ICE"})


def _join(letters: re.Match[str]) -> str:
    word = letters[0].replace(".", "")
    return word.upper() if word.upper() in _ABBREVIATIONS else word


def headline_words(text: str) -> set[str]:
    """Everything one line, a title or its gloss, can be found by.

    A word with accents is there twice, as written and without them: whoever types none finds both.
    Writing without spaces is there by its single letters, its pairs and, in Thai, its threes. Two
    neighbours of a letter or two are there together as well, for "9/11", "1-1" and "AT&T".
    In a headline all in capitals they say nothing about an abbreviation."""
    loud = not any(unicodedata.category(c) in ("Ll", "Lo") and c not in "ªº" for c in text)
    plain = unicodedata.normalize("NFKC", _DOTTED.sub("i", text))
    found: set[str] = set()
    before: tuple[str, str] | None = None
    for han, thai, written in _WORDS.findall(
        _INITIALS.sub(_join, plain.lower() if loud else plain)
    ):
        short = None
        if written in _ABBREVIATIONS:
            found.add(written)
        word = _OPTIONAL.sub(_optional, written.lower()).translate(_SAME)
        if written and not word:
            continue  # a mark alone
        if word:
            spellings = (word, _bare(word))
            found.update(spellings)
            if len(word) <= 2:
                short = spellings
                if before:
                    found.update(f"{a} {b}" for a, b in zip(before, short, strict=True))
        before = short
        run = han or thai
        for length in range(1, 3 if han else 4):
            found.update(run[i : i + length] for i in range(len(run) - length + 1))
    return found


def bucket(word: str) -> int:
    # Identical UTF-8 FNV-1a in the browser. The low bits select a file.
    value = 0x811C9DC5
    for byte in word.encode("utf-8"):
        value = ((value ^ byte) * 0x01000193) & 0xFFFFFFFF
    return value % PARTS


# --- Rows ---------------------------------------------------------------------------------------

type Point = tuple[int, int, int]
type Area = tuple[int, str]


def square(x: int, y: int, z: int) -> int:
    """The one-degree square of a point, counted from the South Pole and the date line."""
    latitude = math.degrees(math.atan2(z, math.hypot(x, y)))
    longitude = math.degrees(math.atan2(y, x))
    return min(179, math.floor(latitude + 90)) * 360 + math.floor(longitude + 180) % 360


@dataclass
class Headline:
    """One title in one language about one place, with every report that carries it."""

    title: str
    language: int
    hash: str
    place: Point | Area
    reports: list[list[object]] = field(default_factory=list[list[object]])
    glosses: set[str] = field(default_factory=set[str])

    @property
    def newest(self) -> tuple[int, int]:
        iv, key = self.reports[0][:2]
        assert isinstance(iv, int) and isinstance(key, int)
        return iv, key


def _write(path: Path, body: object) -> None:
    data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
    Path(temp.name).replace(path)


def build_search(source: Path, destination: Path) -> Path:
    if source.resolve() == destination.resolve():
        raise ValueError("Use a separate reader edition directory")
    raw = (source / "now.json").read_bytes()
    now = read_now(raw)

    def read(key: str) -> bytes:
        if not re.fullmatch(
            r"live/dt=[\d-]{10}/(manifest|hour|titles|shards)/[a-f0-9]{32}\.(json|arrow)", key
        ):
            raise ValueError("Invalid immutable object path")
        data = (source / key).read_bytes()
        if not is_content_key(key, data):
            raise ValueError("Input disagrees with its immutable object key")
        return data

    manifest = read_pass_manifest(read(now.manifest))
    if manifest.seq != now.seq:
        raise ValueError("Pointer and manifest disagree")

    def units() -> Iterator[tuple[Points, TitleIndex]]:
        for unit in manifest.open:
            yield unit.points, unit.titles
        if manifest.hour:
            for hour in read_hour_manifest(read(manifest.hour)).hours:
                _, index = parse_title_index(read(hour.titles.key))
                yield hour.points, index

    found: dict[tuple[bytes, int, Point | Area], Headline] = {}

    def add(title: shards.TitleRow, place: Point | Area) -> None:
        identity = (title.title_hash, title.lang, place)
        row = found.get(identity)
        if row is None:
            row = Headline(title.title, title.lang, title.title_hash.hex(), place)
            found[identity] = row
        report: list[object] = [title.iv, title.key, title.t, title.outlet, title.url]
        if title.gloss:
            # An outlet's own permission decides whether its line may be shown, so it stays with it.
            report.append([title.gloss.text, title.gloss.model, title.gloss.rough])
            row.glosses.add(title.gloss.text)
        row.reports.append(report)

    for points, titles in units():
        positions = {
            (p.iv, p.key): (p.x, p.y, p.z)
            for p in shards.read_points(read(points.ref.key), points.points)
        }
        for ref in sorted(set(titles.cells.values()), key=lambda r: r.key):
            for title in shards.read_titles(read(ref.key)):
                if position := positions.get((title.iv, title.key)):
                    add(title, position)
        if titles.country:
            for title in shards.read_titles(read(titles.country.key)):
                if title.kind is not None and title.code:
                    add(title, (title.kind, title.code))

    squares: dict[int, list[Headline]] = defaultdict(list)
    areas: dict[Area, list[Headline]] = defaultdict(list)
    for row in found.values():
        row.reports.sort(key=lambda report: (report[0], report[1]), reverse=True)
        if len(row.place) == 3:
            squares[square(*row.place)].append(row)
        else:
            areas[row.place].append(row)

    folder = Path(f"reader-search/v{VERSION}") / Path(now.manifest).stem
    target = destination / folder
    target.mkdir(parents=True, exist_ok=True)
    names: dict[str, str] = json.loads(AREA_NAMES.read_text())
    ordered: list[Headline] = []
    for group in (*sorted(squares.items()), *sorted(areas.items())):
        ordered.extend(sorted(group[1], key=lambda row: row.newest, reverse=True))
    numbers = {area: number for number, area in enumerate(sorted(areas))}
    _write(
        target / "places.json",
        {
            "v": VERSION,
            "chunk": CHUNK,
            "parts": PARTS,
            "squares": [n for at, rows in sorted(squares.items()) for n in (at, len(rows))],
            "areas": [
                [kind, code, len(rows), names.get(code, names.get(code[:2]))]
                for (kind, code), rows in sorted(areas.items())
            ],
        },
    )

    def body(row: Headline) -> list[object]:
        place = numbers[row.place] if len(row.place) == 2 else row.place
        return [row.title, row.language, row.hash, place, row.reports]

    for i in range(0, len(ordered), CHUNK):
        _write(target / f"rows-{i // CHUNK}.json", [body(row) for row in ordered[i : i + CHUNK]])
    terms: dict[int, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    newest_first = sorted(enumerate(ordered), key=lambda item: item[1].newest, reverse=True)
    for number, row in newest_first:
        for word in sorted(set[str]().union(*map(headline_words, (row.title, *row.glosses)))):
            terms[bucket(word)][word].append(number)
    for part in range(PARTS):
        _write(target / f"terms-{part}.json", terms.get(part, {}))
    pointer = {**json.loads(raw), "reader_search": folder.as_posix() + "/"}
    _write(target / "now.json", pointer)
    _write(destination / "now.json", pointer)
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    build_search(args.source, args.destination)


if __name__ == "__main__":
    main()
