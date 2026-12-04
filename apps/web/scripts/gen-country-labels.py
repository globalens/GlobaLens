"""Extract Natural Earth's cartographer-placed low-zoom country labels.

Input is ne_110m_admin_0_countries.geojson from natural-earth-vector v5.1.2.
Regenerate with python apps/web/scripts/gen-country-labels.py <input>.
"""

import hashlib
import json
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(source).hexdigest() != "6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f":
    raise SystemExit("unexpected Natural Earth country catalogue")
labels = []
for feature in json.loads(source)["features"]:
    data = feature["properties"]
    if data["MIN_LABEL"] <= 3:
        labels.append([
            data["NAME"], round(data["LABEL_X"], 2), round(data["LABEL_Y"], 2),
            data["LABELRANK"], data["MIN_LABEL"],
        ])
labels.sort(key=lambda row: (row[3], row[0]))
target = Path(__file__).resolve().parents[1] / "src/globe/country-labels.json"
target.write_text("[\n" + ",\n".join(json.dumps(row, ensure_ascii=False) for row in labels) + "\n]\n")
