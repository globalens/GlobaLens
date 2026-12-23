"""Count the people under a hazard footprint: Kontur's H3 cells against a GDACS polygon.

Run: python footprint.py population.gpkg polygons.json SELECTOR [SELECTOR ...]

population.gpkg  a Kontur country extract, unzipped
polygons.json    the answer of GDACS polygons/getgeometry for one event
SELECTOR         a polygon class (Poly_Circle), a class and label ("Poly_Red|120 km/h"),
                 or mmi>=6.5 for the union of an earthquake's shaking contours

Each footprint is counted twice: cells whose centre is inside, and cells that touch it at all.
Needs h3, numpy and shapely, which the repository does not install.
"""

import json
import sqlite3
import sys

import h3
import numpy as np
import shapely
from shapely.geometry import shape

EDGE_DEGREES = 0.02  # wider than one resolution 8 cell, so no touching cell is missed


def footprint(features, selector):
    parts = []
    for feature in features:
        kind, label = feature["properties"]["Class"], feature["properties"]["polygonlabel"]
        if selector.startswith("mmi>="):
            wanted = kind.startswith("Poly_SMPInt") and float(label.split()[-1]) >= float(
                selector[5:]
            )
        else:
            wanted = selector in (kind, f"{kind}|{label}")
        if wanted:
            parts.append(shapely.make_valid(shape(feature["geometry"])))
    if not parts:
        raise SystemExit(f"no polygon matches {selector!r}")
    return shapely.union_all(parts)


def main():
    database = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
    cells, people = zip(*database.execute("select h3, population from population"), strict=True)
    people = np.array(people, float)
    centres = np.array([h3.cell_to_latlng(cell) for cell in cells])
    points = shapely.points(centres[:, 1], centres[:, 0])
    with open(sys.argv[2], encoding="utf-8") as handle:
        features = json.load(handle)["features"]
    for selector in sys.argv[3:]:
        area = footprint(features, selector)
        shapely.prepare(area)
        inside = shapely.contains(area, points)
        touching = inside.copy()
        for i in np.nonzero(~inside & (shapely.distance(area, points) < EDGE_DEGREES))[0]:
            ring = [(lng, lat) for lat, lng in h3.cell_to_boundary(cells[i])]
            touching[i] = shapely.intersects(area, shapely.Polygon(ring))
        print(
            f"{selector}: centre inside {inside.sum()} cells, {people[inside].sum():,.0f} people; "
            f"touching {touching.sum()} cells, {people[touching].sum():,.0f} people"
        )


if __name__ == "__main__":
    main()
