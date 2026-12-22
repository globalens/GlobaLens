"""Build the offline reader index from Natural Earth v5.1.2 populated places (1:50m).

more-places.json, beside this file, adds large cities and places in the news that the 1:50m list
lacks. Each row names the Wikidata item (CC0) that its coordinate and other spellings come from.

Writes src/globe/place-index.json, and one file of other spellings for each script in
public/place-names/. The search box loads such a file only when someone types in that script.

Input: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_populated_places.geojson
Usage: python3 apps/web/scripts/gen-places.py /path/to/ne_50m_populated_places.geojson
"""

import hashlib
import json
import math
import re
import sys
import unicodedata
from collections import Counter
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
ORDINARY = {
    *("bale", "barrow", "bose", "brack", "canton", "caza", "grenade", "humus", "luck", "palmer"),
    *("pristine", "rest", "valence"),
}

# Natural Earth counts more people in the smaller Suzhou, in Anhui. People mean the one in Jiangsu.
SMALLER = {("Suzhou", "Anhui"): ("Suzhou", "Jiangsu")}
# Natural Earth puts Prague in Chicago's time zone.
ZONES = {("Prague", "Czechia"): "Europe/Prague"}
# Natural Earth gives this city in Niger its capital's English name. Its other names say Maradi.
RENAMED = {(7.096, 13.492): "Maradi"}
# A city carries the country that GDELT gives it, so that a heading and its headlines agree. These
# differ in Natural Earth. GDELT names no place at the two that have no country here. Checked in
# the files of 9 to 15 November 2026. One exception (ADR-0044): Palestinian cities say Palestine,
# as the United Nations lists them. GDELT says Israel for Gaza City and Hebron.
COUNTRIES = {
    ("Sevastopol", "Russia"): ("Ukraine", "UA"),
    ("Laayoune", "Morocco"): ("Western Sahara", "EH"),
    ("Hargeisa", "Somaliland"): ("Somalia", "SO"),
    ("Berbera", "Somaliland"): ("", ""),
    ("Bir Lehlou", "Western Sahara"): ("", ""),
    ("Kaédi", "Senegal"): ("Mauritania", "MR"),
    ("Fort-de-France", "France"): ("Martinique", "MQ"),
    ("Basse-Terre", "France"): ("Guadeloupe", "GP"),
    ("Saint-Denis", "France"): ("Réunion", "RE"),
}
# Everyday spellings that Natural Earth lacks, or has only in a longer form such as "תל אביב-יפו".
EVERYDAY = {
    "Tokyo": ["도쿄"],
    "New York City": ["न्यूयॉर्क"],
    "Moscow": ["मॉस्को"],
    "Paris": ["पेरिस"],
    "Bengaluru": ["बेंगलुरु"],
    "Washington": ["워싱턴", "华盛顿", "華盛頓", "ワシントン", "वॉशिंगटन", "וושינגטון"],
    "Pyongyang": ["평양"],
    "Tel Aviv": ["תל אביב"],
    "Minsk": ["Мінск"],
    "Mecca": ["مكة"],
}


def script_of(spelling):
    letter = next((c for c in spelling if c.isalpha()), None)
    return letter and SCRIPTS.get(unicodedata.name(letter, "").split(" ")[0])


def with_everyday(name, script, row):
    """One row of a script's file, with the everyday spellings of that city added."""
    known = row.split("|") if row else []
    extra = [s for s in EVERYDAY.get(name, []) if script_of(s) == script and s not in known]
    return "|".join(known + extra)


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
                script = script_of(spelling)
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
    name = (
        RENAMED.get((round(row["LONGITUDE"], 3), round(row["LATITUDE"], 3)))
        or row["NAME_EN"]
        or row["NAME"]
    )
    # Browsers know Kosovo as XK. Natural Earth has no code for it.
    country, code = COUNTRIES.get(
        (name, row["ADM0NAME"]),
        (row["ADM0NAME"], "XK" if row["ADM0NAME"] == "Kosovo" else row["ISO_A2"]),
    )
    places.append(
        (
            row["POP_MAX"],
            name,
            country,
            round(row["LONGITUDE"], 3),
            round(row["LATITUDE"], 3),
            ZONES.get((row["NAME_EN"], row["ADM0NAME"])) or row["TIMEZONE"] or "",
            row["ADM0CAP"],
            code,
            row,
        )
    )
people = {(name, row["ADM1NAME"]): count for count, name, *_, row in places}
places = [
    (
        people[SMALLER[key]] - 1 if (key := (name, rest[-1]["ADM1NAME"])) in SMALLER else count,
        name,
        *rest,
    )
    for count, name, *rest in places
]
# Population order gives ambiguous searches their most likely first match.
places.sort(key=lambda row: (-row[0], row[1], row[2]))


def zone_near(country, longitude, latitude):
    """The time zone of the closest Natural Earth city in the same country."""

    def distance(place):
        across = (place[3] - longitude) * math.cos(math.radians(latitude))
        return across**2 + (place[4] - latitude) ** 2

    closest = min((place for place in known if place[2] == country), key=distance)
    return closest[5], closest[7]


# The added cities follow in the order of their table, so no Natural Earth city moves.
known = tuple(places)
taken_names = {(place[1], place[2]) for place in known}
for city in json.loads((Path(__file__).parent / "more-places.json").read_text()):
    if (city["name"], city["country"]) in taken_names:
        raise SystemExit(f"{city['name']} is already in Natural Earth's list")
    zone, code = zone_near(city["country"], city["longitude"], city["latitude"])
    row = dict.fromkeys(OTHER_NAMES) | {"NAMEALT": "|".join(city["names"]), "ADM1NAME": None}
    places.append(
        (0, city["name"], city["country"], city["longitude"], city["latitude"], zone, 0, code, row)
    )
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
# Two cities of one country can share a name. Only those carry their province.
named = Counter((name, country) for _, name, country, *_ in places)
areas = {
    str(i): row["ADM1NAME"]
    for i, (_, name, country, *_, row) in enumerate(places)
    if named[name, country] > 1 and row["ADM1NAME"]
}
catalogue = {"areas": areas, "countries": codes, "regions": list(regions), **columns}
output.write_text(json.dumps(catalogue, ensure_ascii=False, indent=1) + "\n")

# One row for each city, in the order of the index above. A row may be empty.
taken = {fold(name) for name in columns["name"]} | {fold(country) for country in codes}
spellings = [other_names(row, name, taken) for _, name, *_, row in places]
folder = Path(__file__).resolve().parents[1] / "public/place-names"
folder.mkdir(exist_ok=True)
for script in sorted(set(SCRIPTS.values())):
    rows = [
        with_everyday(name, script, "|".join(found.get(script, [])))
        for name, found in zip(columns["name"], spellings, strict=True)
    ]
    (folder / f"{script}.json").write_text(
        json.dumps(rows, ensure_ascii=False, separators=(",\n", ":")) + "\n"
    )
