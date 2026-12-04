"""Build the offline reader index from Natural Earth v5.1.2 populated places (1:50m).

Input: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_populated_places.geojson
Usage: python3 apps/web/scripts/gen-places.py /path/to/ne_50m_populated_places.geojson
"""

import hashlib
import json
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(source).hexdigest() != "da4662b7bbfeb897d02f228c5839131dce27acff5717630f91ccff4f67828ee7":
    raise SystemExit("unexpected Natural Earth place catalogue")
places = []
for feature in json.loads(source)["features"]:
    row = feature["properties"]
    places.append((
        row["POP_MAX"], row["NAME_EN"] or row["NAME"], row["ADM0NAME"],
        round(row["LONGITUDE"], 3), round(row["LATITUDE"], 3), row["TIMEZONE"] or "", row["ADM0CAP"],
    ))
# Population order gives ambiguous searches their most likely first match.
places.sort(key=lambda row: (-row[0], row[1], row[2]))
output = Path(__file__).resolve().parents[1] / "src/globe/place-index.json"
# Cities often share both their country and time zone. Store each pair once.
regions = {}
columns = {"name": [], "region": [], "longitude": [], "latitude": [], "capital": []}
for _, name, country, longitude, latitude, zone, capital in places:
    region = regions.setdefault((country, zone), len(regions))
    columns["name"].append(name)
    columns["region"].append(region)
    columns["longitude"].append(round(longitude * 1000))
    columns["latitude"].append(round(latitude * 1000))
    columns["capital"].append(capital)

# Keep like values together for compression. Coordinates in this pinned catalogue
# already have three decimal places, so integer thousandths preserve every value.
catalogue = {"regions": list(regions), **columns}
output.write_text(json.dumps(catalogue, ensure_ascii=False, indent=1) + "\n")
