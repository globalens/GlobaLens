"""Build the offline reader index from Natural Earth v5.1.2 populated places (1:50m).

Writes src/globe/place-index.json, and one file of other spellings for each script in
public/place-names/. The search box loads such a file only when someone types in that script.

Input: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_populated_places.geojson
Usage: python3 apps/web/scripts/gen-places.py /path/to/ne_50m_populated_places.geojson
"""

import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

source = Path(sys.argv[1]).read_bytes()
if (
    hashlib.sha256(source).hexdigest()
    != "da4662b7bbfeb897d02f228c5839131dce27acff5717630f91ccff4f67828ee7"
):
    raise SystemExit("unexpected Natural Earth place catalogue")
OTHER_NAMES = ["NAME", "NAMEPAR", "NAMEALT", "NAMEASCII"]
for code in [
    "DE",
    "ES",
    "FR",
    "PT",
    "RU",
    "ZH",
    "AR",
    "BN",
    "EL",
    "HI",
    "HU",
    "ID",
    "IT",
    "JA",
    "KO",
    "NL",
    "PL",
    "SV",
    "TR",
    "VI",
    "FA",
    "HE",
    "UK",
    "UR",
    "ZHT",
]:
    OTHER_NAMES.append("NAME_" + code)
SCRIPTS = {
    "LATIN": "latin",
    "CYRILLIC": "cyrillic",
    "GREEK": "greek",
    "ARABIC": "arabic",
    "HEBREW": "hebrew",
    "CJK": "han",
    "KATAKANA": "han",
    "HIRAGANA": "han",
    "HANGUL": "hangul",
    "DEVANAGARI": "devanagari",
    "BENGALI": "bengali",
}
# Spellings that are everyday English words. Someone who types one means the word.
ORDINARY = {"barrow", "bose", "brack", "canton", "caza", "palmer", "pristine", "valence"}


def fold(text):
    text = unicodedata.normalize("NFKD", text).casefold()
    return "".join(c for c in text if not unicodedata.combining(c)).strip()


def other_names(row, main, taken):
    """Other spellings of one city, by script. `taken` holds every city and country main name."""
    seen = {fold(main)}
    found = {}
    for key in OTHER_NAMES:
        for part in (row[key] or "").split("|"):
            # "Suzhou, Anhui" and "Ciudad de Guatemala (Guatemala City)" start with the name itself.
            name = unicodedata.normalize("NFC", re.split(r"[,(]", part)[0]).strip()
            # "Seoul City" and "Nagoya City" are written with a suffix that people leave out.
            short = re.sub(r"(?<=..)(?:특별시|광역시|시|市|都)$", "", name)
            for spelling in (name, short):
                letter = next((c for c in spelling if c.isalpha()), None)
                script = letter and SCRIPTS.get(unicodedata.name(letter, "").split(" ")[0])
                folded = fold(spelling)
                if not script or folded in seen or folded in taken or folded in ORDINARY:
                    continue
                if re.search(r"[0-9)/:]", spelling) or (script == "latin" and len(folded) < 4):
                    continue
                seen.add(folded)
                found.setdefault(script, []).append(spelling)
    return found


places = []
for feature in json.loads(source)["features"]:
    row = feature["properties"]
    places.append(
        (
            row["POP_MAX"],
            row["NAME_EN"] or row["NAME"],
            row["ADM0NAME"],
            round(row["LONGITUDE"], 3),
            round(row["LATITUDE"], 3),
            row["TIMEZONE"] or "",
            row["ADM0CAP"],
            # Natural Earth has no code for Kosovo or Somaliland. Browsers know Kosovo as XK.
            {"Kosovo": "XK", "Somaliland": ""}.get(row["ADM0NAME"], row["ISO_A2"]),
            row,
        )
    )
# Population order gives ambiguous searches their most likely first match.
places.sort(key=lambda row: (-row[0], row[1], row[2]))
output = Path(__file__).resolve().parents[1] / "src/globe/place-index.json"
# Cities often share both their country and time zone. Store each pair once.
regions = {}
columns = {"name": [], "region": [], "longitude": [], "latitude": [], "capital": []}
codes = {}
for _, name, country, longitude, latitude, zone, capital, code, _ in places:
    region = regions.setdefault((country, zone), len(regions))
    codes.setdefault(country, code)
    columns["name"].append(name)
    columns["region"].append(region)
    columns["longitude"].append(round(longitude * 1000))
    columns["latitude"].append(round(latitude * 1000))
    columns["capital"].append(capital)

# Keep like values together for compression. Coordinates in this pinned catalogue
# already have three decimal places, so integer thousandths preserve every value.
# Each region's first city supplies a whole-degree origin for the remaining coordinates.
# Short local offsets compress better and retain the exact integer thousandths.
for axis in ("longitude", "latitude"):
    origins = {}
    for i, (region, value) in enumerate(zip(columns["region"], columns[axis], strict=True)):
        if region in origins:
            columns[axis][i] = value - origins[region]
        else:
            origins[region] = (value // 1000) * 1000
catalogue = {"countries": codes, "regions": list(regions), **columns}
output.write_text(json.dumps(catalogue, ensure_ascii=False, indent=1) + "\n")

# One row for each city, in the order of the index above. A row may be empty.
taken = {fold(name) for name in columns["name"]} | {fold(country) for country in codes}
spellings = [other_names(row, name, taken) for _, name, *_, row in places]
folder = Path(__file__).resolve().parents[1] / "public/place-names"
folder.mkdir(exist_ok=True)
for script in sorted(set(SCRIPTS.values())):
    rows = ["|".join(found.get(script, [])) for found in spellings]
    (folder / f"{script}.json").write_text(
        json.dumps(rows, ensure_ascii=False, separators=(",\n", ":")) + "\n"
    )
