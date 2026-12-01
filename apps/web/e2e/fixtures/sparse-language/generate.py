"""Invented Arabic copies, written with the real point and title encoders for the browser test."""

import json
from dataclasses import replace
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path

from gdelt import LANGS
from worker.shards import Article, interval_index, minutes, point_shard, title_shards

root = Path(__file__).resolve().parent
stamp = datetime(2026, 11, 29, 23, 45, tzinfo=UTC)
text = "تقرير تجريبي"
row = Article(
    iv=interval_index(stamp),
    key=2**31 + 1,
    lang=next(lang.index for lang in LANGS if lang.tag == "ar"),
    t=minutes(stamp),
    outlet="arabic.example",
    kind=4,
    code="",
    lat=20,
    lon=30,
    title=text,
    url="https://arabic.example/synthetic",
    title_hash=sha256(text.encode()).digest()[:8],
)
rows = [
    row,
    replace(row, key=row.key + 1, t=row.t - 7, url="https://arabic.example/earlier"),
    replace(row, key=row.key + 2, t=row.t - 3, outlet="ثان.example", url="https://second.example/synthetic"),
]
points = point_shard(rows)
titles, _ = title_shards(rows)
(root / "points.arrow").write_bytes(points.data)
(root / "titles.arrow").write_bytes(titles[0].data)
(root / "segments.json").write_text(
    json.dumps({"points": points.points, "areas": points.areas}) + "\n"
)
