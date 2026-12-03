"""Build on-demand worldwide city-headline search for a static, private reader edition.

Read only immutable objects reachable from now.json. Output is reader display data and must
follow the same access and retention rules as its title shards.
"""

import argparse
import json
import math
import re
import tempfile
import unicodedata
from collections import defaultdict
from collections.abc import Iterator
from pathlib import Path
from typing import NotRequired, TypedDict

from worker import shards
from worker.dataplane import is_content_key
from worker.manifest import Points, TitleIndex, read_hour_manifest, read_now, read_pass_manifest
from worker.manifest import read_title_index as parse_title_index

CHUNK = 64
_CJK = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]")


class EnglishLine(TypedDict):
    text: str
    model: str
    rough: bool


class Result(TypedDict):
    gloss: NotRequired[EnglishLine]
    title: str
    outlet: str
    language: int
    url: str | None
    latitude: float
    longitude: float
    iv: int
    key: int


def tokens(text: str) -> Iterator[str]:
    folded = "".join(
        c
        for c in unicodedata.normalize("NFKD", text.lower())
        if not unicodedata.category(c).startswith("M")
    )
    for word in re.findall(r"[^\W_]+", folded):
        if len(word) > 1 and all(_CJK.fullmatch(c) for c in word):
            yield from (word[i : i + 2] for i in range(len(word) - 1))
        else:
            yield word


def bucket(word: str) -> int:
    # Identical UTF-8 FNV-1a in the browser. Only the low byte selects a partition.
    value = 0x811C9DC5
    for byte in word.encode("utf-8"):
        value = ((value ^ byte) * 0x01000193) & 0xFFFFFFFF
    return value & 255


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

    rows: dict[tuple[bytes, int, int, int, int], Result] = {}
    for points, titles in units():
        positions = {
            (p.iv, p.key): p for p in shards.read_points(read(points.ref.key), points.points)
        }
        for ref in sorted(set(titles.cells.values()), key=lambda r: r.key):
            for title in shards.read_titles(read(ref.key)):
                pos = positions.get((title.iv, title.key))
                if pos is None:
                    continue
                item: Result = {
                    "iv": title.iv,
                    "key": title.key,
                    "title": title.title,
                    "outlet": title.outlet,
                    "language": title.lang,
                    "url": title.url,
                    "latitude": round(math.degrees(math.atan2(pos.z, math.hypot(pos.x, pos.y))), 4),
                    "longitude": round(math.degrees(math.atan2(pos.y, pos.x)), 4),
                }
                if title.gloss:
                    item["gloss"] = {
                        "text": title.gloss.text,
                        "model": title.gloss.model,
                        "rough": title.gloss.rough,
                    }
                identity = (title.title_hash, title.lang, pos.x, pos.y, pos.z)
                old = rows.get(identity)
                if old is None or (item["iv"], item["key"]) > (old["iv"], old["key"]):
                    rows[identity] = item
    folder = Path("reader-search/v1") / Path(now.manifest).stem
    target = destination / folder
    target.mkdir(parents=True, exist_ok=True)
    ordered = sorted(rows.values(), key=lambda r: (-r["iv"], -r["key"]))
    terms: dict[int, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for i in range(0, len(ordered), CHUNK):
        _write(target / f"rows-{i // CHUNK}.json", ordered[i : i + CHUNK])
    for i, row in enumerate(ordered):
        gloss = row.get("gloss")
        searchable = row["title"] + (" " + gloss["text"] if gloss else "")
        for word in sorted(set(tokens(searchable))):
            terms[bucket(word)][word].append(i)
    for n in range(256):
        _write(target / f"terms-{n}.json", terms[n])
    pointer = {**json.loads(raw), "reader_search": folder.as_posix() + "/"}
    _write(target / "now.json", pointer)
    _write(destination / "now.json", pointer)
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    build_search(args.source, args.destination)


if __name__ == "__main__":
    main()
