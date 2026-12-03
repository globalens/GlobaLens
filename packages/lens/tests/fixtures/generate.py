"""Regenerate the synthetic point and title goldens using #16's installed worker package.

Run this file with the Python environment from the data-plane branch. PyArrow supplies the
expected rows independently of the browser decoder. No fixture-week input is read.
"""

import json
from dataclasses import replace
from hashlib import sha256
from pathlib import Path

import pyarrow as pa

from gdelt.lang import from_srclc

from apps.jobs.translation.shard import enrich
from worker.translation import Gloss
from worker.shards import Article, point_shard, read_areas, read_points, title_shards

HERE = Path(__file__).resolve().parent


def article(
    key: int,
    kind: int,
    code: str = "",
    lat: float | None = None,
    lon: float | None = None,
    lang: int = 0,
) -> Article:
    return Article(
        iv=123456,
        key=key,
        lang=lang,
        t=12345 + key % 8,
        outlet="example.invalid",
        kind=kind,
        code=code,
        lat=lat,
        lon=lon,
        title=None,
        url=None,
        title_hash=None,
    )


def main() -> None:
    rows = [
        article(1, 3, lat=0.0, lon=0.0),
        article(2**31 + 2, 4, lat=-35.5, lon=-120.25, lang=255),
        article(3, 1, "US"),
        article(4, 1, "US"),
        article(5, 5, "UP12", lang=5),
        article(6, 0, lang=255),
    ]
    expected = {}
    for name, articles in (("mixed", rows), ("empty", [])):
        shard = point_shard(articles)
        (HERE / f"{name}.arrow").write_bytes(shard.data)
        expected[name] = {
            "ref": {
                "bytes": len(shard.data),
                "rows": shard.rows,
                "segments": {"points": shard.points, "areas": shard.areas},
            },
            "points": [row._asdict() for row in read_points(shard.data, shard.points)],
            "areas": [row._asdict() for row in read_areas(shard.data, shard.areas)],
        }
    (HERE / "point-shards.json").write_text(json.dumps(expected, indent=2) + "\n")


    titles = [
        (1, "Synthetic morning report", "first.example", 100),
        (2, "Synthetic morning report", "second.example", 95),
        (3, "تقرير تجريبي", "first.example", 90),
        (4, "Synthetic outside point", "other.example", 110),
    ]
    title_rows = [
        replace(
            article(key, 4, lat=48, lon=33),
            t=time,
            title=title,
            title_hash=sha256(title.encode()).digest()[:8],
            outlet=outlet,
            url=None if key == 3 else f"https://{outlet}/example",
            lang=255 if key == 3 else 0,
        )
        for key, title, outlet, time in titles
    ]
    cells, country = title_shards(title_rows)
    assert len(cells) == 1 and country is None
    (HERE / "titles.arrow").write_bytes(cells[0].data)
    spanish = from_srclc("spa")
    assert spanish is not None
    translated_rows = [
        replace(title_rows[0], title="El parque abre", title_hash=sha256(b"El parque abre").digest()[:8], lang=spanish.index),
        title_rows[1],
    ]
    source = title_shards(translated_rows)[0][0].data
    table = pa.ipc.open_stream(source).read_all()
    (HERE / "translated.arrow").write_bytes(enrich(table, [Gloss("The park opens", "synthetic-v1", True), None]))


if __name__ == "__main__":
    main()
