"""Regenerate the synthetic point-shard goldens using #16's installed worker package.

Run this file with the Python environment from the data-plane branch. PyArrow supplies the
expected rows independently of the browser decoder. No fixture-week input is read.
"""

import json
from pathlib import Path

from worker.shards import Article, point_shard, read_areas, read_points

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


if __name__ == "__main__":
    main()
