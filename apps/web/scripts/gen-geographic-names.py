"""Build a local fallback for views beyond the available city and map labels.

Pass a directory containing the three pinned GeoJSON files below
from https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson.
The reader loads one 30-degree tile only when its map cannot supply a name.
"""

import hashlib
import json
import sys
from pathlib import Path

SOURCES = [
    ("50m_lakes", "d350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52"),
    ("10m_admin_0_countries", "239eec57ac17f100a11e2536cffc56752c318b50ae765b0918ff7aab4ce8f255"),
    ("50m_geography_marine_polys", "6fe58083e0cc5c7fad9e396970e28a8580bbd8770cfa4d1d7b5a34423e912f97"),
]


def compact(ring: list[list[float]]) -> list[int]:
    """Thin nearly straight segments; preserve small islands at their original scale."""
    points = [(round(x * 1000), round(y * 1000)) for x, y in ring]
    retained = {0, len(points) - 1}
    spans = [(0, len(points) - 1)]
    while spans:
        start, end = spans.pop()
        x, y = points[start]
        dx, dy = points[end][0] - x, points[end][1] - y
        length2 = dx * dx + dy * dy
        largest = 15**2  # 0.015 degrees perpendicular to the retained segment
        split = None
        for i in range(start + 1, end):
            sx, sy = points[i][0] - x, points[i][1] - y
            fraction = max(0, min(1, (sx * dx + sy * dy) / length2)) if length2 else 0
            error = (sx - fraction * dx) ** 2 + (sy - fraction * dy) ** 2
            if error > largest:
                largest, split = error, i
        if split is not None:
            retained.add(split)
            spans.extend([(start, split), (split, end)])
    selected = [points[i] for i in sorted(retained)] if len(retained) >= 4 else points
    return [coordinate for point in selected[:-1] for coordinate in point]


def catalogue(directory: Path) -> list:
    polygons = []
    for layer, (kind, digest) in enumerate(SOURCES):
        data = (directory / f"ne_{kind}.geojson").read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise SystemExit(f"unexpected Natural Earth {kind} catalogue")
        for feature in json.loads(data)["features"]:
            props = feature["properties"]
            name = props.get("ADMIN") or props.get("name_en")
            if kind == "50m_lakes":
                name = props.get("name") or name
            if kind == "50m_geography_marine_polys" and props["featurecla"] == "ocean":
                name = props["name"].title()
            if not name:
                continue
            coordinates = feature["geometry"]["coordinates"]
            parts = coordinates if feature["geometry"]["type"] == "MultiPolygon" else [coordinates]
            for part in parts:
                rings = [compact(ring) for ring in part]
                exterior = rings[0]
                xs, ys = exterior[::2], exterior[1::2]
                bounds = [min(xs), min(ys), max(xs), max(ys)]
                area = (bounds[2] - bounds[0]) * (bounds[3] - bounds[1])
                # Named lakes cut through admin polygons. Marine label areas can overlap
                # one another and even extend over land. Prefer land, then the local sea.
                polygons.append(((layer, props.get("featurecla") == "ocean", area), [name, bounds, rings]))
    return [row for _, row in sorted(polygons, key=lambda entry: entry[0])]


def clip(ring, axis, boundary, direction):
    """Clip a closed ring to one side of a tile edge, retaining edge intersections."""
    result = []
    previous = ring[-1]
    for point in ring:
        was_inside = (previous[axis] - boundary) * direction >= 0
        inside = (point[axis] - boundary) * direction >= 0
        if inside != was_inside:
            fraction = (boundary - previous[axis]) / (point[axis] - previous[axis])
            other = round(previous[1 - axis] + fraction * (point[1 - axis] - previous[1 - axis]))
            result.append((boundary, other) if axis == 0 else (other, boundary))
        if inside:
            result.append(point)
        previous = point
    return result


def bounded_ring(flat, bounds):
    ring = list(zip(flat[::2], flat[1::2], strict=True))
    for axis, edge, direction in [(0, bounds[0], 1), (1, bounds[1], 1),
                                  (0, bounds[2], -1), (1, bounds[3], -1)]:
        if not ring:
            break
        ring = clip(ring, axis, edge, direction)
    return [n for point in ring for n in point] if len(set(ring)) >= 3 else []


def write_tiles(directory, rows):
    directory.mkdir(exist_ok=True)
    for y in range(6):
        for x in range(12):
            west, south = (x * 30 - 180) * 1000, (y * 30 - 90) * 1000
            bounds = [west, south, west + 30000, south + 30000]
            tile = []
            for name, (left, bottom, right, top), rings in rows:
                if left > bounds[2] or right < west or top < south or bottom > bounds[3]:
                    continue
                exterior = bounded_ring(rings[0], bounds)
                if exterior:
                    holes = [hole for ring in rings[1:] if (hole := bounded_ring(ring, bounds))]
                    tile.append([name, [max(west, left), max(south, bottom),
                                        min(bounds[2], right), min(bounds[3], top)], [exterior, *holes]])
            encoded = (json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in tile)
            (directory / f"{y * 12 + x}.json").write_text("[\n" + ",\n".join(encoded) + "\n]\n")


if __name__ == "__main__":
    write_tiles(Path(__file__).resolve().parents[1] / "public/geographic-names", catalogue(Path(sys.argv[1])))
