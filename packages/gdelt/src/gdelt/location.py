"""V2Locations: every mention of a place, and the one that stands for the article.

An entry is `type#name#country#adm1#adm2#lat#lon#featureID#offset`; entries are separated by
`;`. `type` is GDELT's Geo_Type:

    1 country   2 US state   3 US city   4 world city   5 world state (ADM1)

The primary location of an article (plan section 7, ADR-0048). GDELT finds names in a text, and
a name can be a person, a newspaper or another town of the same name. So a town needs a witness:

1. Take the towns (Geo_Type 3 or 4) in the order of the text. Some names GDELT always reads
   wrongly. Our list (`gdelt.place_tables`) says what such a name stands for: the right town, only
   a state, or no place at all. After a name that is no place, the next town is taken.
2. That town is the article's place if one of these holds:
   - the outlet's reports usually name that country;
   - the text names another place in that country;
   - the town is named in the first 250 characters;
   - the town is Washington or Brussels, which stand for a government everywhere.
3. Otherwise the article has no place. A headline at a wrong place is worse than one without.
4. An article without a town gets the first state it names, and failing that the first country.

Selection is on Geo_Type and never on FeatureID. The codebook says FeatureID is blank for
types 1, 2 and 5; the live files disagree (types 1 and 2 carry text codes, type 5 carries
signed numeric IDs exactly like cities), so "has a FeatureID" does not mean "is a point".

Types 1, 2 and 5 carry the coordinates of a centroid. A centroid is not where anything
happened, so only a city-level primary location has `lat` and `lon`. `BLOCKLISTED_CENTROIDS`
is the second guard: whatever its type claims, an entry sitting on one of those coordinates
counts as country-level and is never a point.
"""

import re
from collections.abc import Iterable, Sequence
from typing import NamedTuple

from glcore.untrusted import sanitize

from gdelt.place_tables import TOWN_NAMES, Reading

__all__ = [
    "BLOCKLISTED_CENTROIDS",
    "EARLY",
    "SEATS_OF_GOVERNMENT",
    "Location",
    "PrimaryLocation",
    "counted_as",
    "names_another_place",
    "parse_locations",
    "select_primary",
    "towns_in_text_order",
]

BLOCKLISTED_CENTROIDS: frozenset[tuple[float, float]] = frozenset(
    {
        (39.828175, -98.5795),  # the geographic centre of the contiguous United States, in Kansas
    }
)

EARLY = 250
"""A town named in this many characters from the start needs no other witness."""

SEATS_OF_GOVERNMENT = frozenset({"USDC", "BE11"})
"""Washington and Brussels: reports from every country name them, far from any other mention of
the United States or Belgium, and mean the place."""

# GDELT writes two codes for one place, or splits places that reports name together: Serbia; Hong
# Kong and Macau with China; Puerto Rico with the United States; Gaza City and Hebron as Israel,
# but Ramallah as West Bank. Counting them together only decides whether a town has a witness. A
# place always keeps the code that GDELT gave it.
_COUNTED_WITH = {"RB": "RI", "HK": "CH", "MC": "CH", "RQ": "US", "WE": "IS", "GZ": "IS"}

_AMERICAN_STATE = re.compile(r"US(?!DC|00)..")  # not Washington, D.C.: every report names it

_NUMBER = r"-?\d{1,3}(?:\.\d+)?"
_ENTRY = re.compile(
    r"([1-5])#([^#;]*)#([A-Za-z0-9]{0,3})#([A-Za-z0-9]{0,6})#([A-Za-z0-9]{0,8})#"
    rf"({_NUMBER})?#({_NUMBER})?#(-?[A-Za-z0-9]{{0,16}})#(\d{{1,9}})"
)
_NOT_PRINTABLE_ASCII = re.compile(r"[^\x20-\x7e]")


class Location(NamedTuple):
    """One mention of a place, as GDELT wrote it."""

    geo_type: int
    name: str
    country: str  # FIPS 10-4 country code
    adm1: str  # country code plus ADM1 code; the bare country code on a country entry
    adm2: str
    lat: float | None
    lon: float | None
    feature_id: str
    offset: int  # character offset of the mention in the article text


class PrimaryLocation(NamedTuple):
    """The location that stands for an article.

    `geo_type` is the precision it is used at: 3 or 4 is a point; 2 or 5 is an ADM1-level
    area; 1 is a country. `lat` and `lon` are set for points only.
    """

    geo_type: int
    name: str
    country: str
    adm1: str  # empty at country level
    lat: float | None
    lon: float | None
    feature_id: str  # empty when `demoted`, and when our list gave the place
    offset: int
    demoted: bool  # a blocklisted centroid whose own type claimed more than country level

    @property
    def is_point(self) -> bool:
        return self.geo_type == 3 or self.geo_type == 4


def parse_locations(column: str) -> tuple[tuple[Location, ...], int]:
    """Parse a V2Locations column. Returns the well-formed entries in column order and the
    number of malformed entries, which are skipped."""
    if not column:
        return (), 0
    # Gazetteer names are almost always printable ASCII; only the others need the sanitizer.
    clean_names = _NOT_PRINTABLE_ASCII.search(column) is None
    locations: list[Location] = []
    malformed = 0
    for entry in column.split(";"):
        if not entry:
            continue
        match = _ENTRY.fullmatch(entry)
        if match is None:
            malformed += 1
            continue
        geo_type, name, country, adm1, adm2, lat_text, lon_text, feature_id, offset = match.groups()
        lat = float(lat_text) if lat_text else None
        lon = float(lon_text) if lon_text else None
        if (lat is not None and not -90.0 <= lat <= 90.0) or (
            lon is not None and not -180.0 <= lon <= 180.0
        ):
            malformed += 1
            continue
        if (lat is None) != (lon is None):
            malformed += 1
            continue
        locations.append(
            Location(
                int(geo_type),
                name if clean_names else sanitize(name),
                country,
                adm1,
                adm2,
                lat,
                lon,
                feature_id,
                int(offset),
            )
        )
    return tuple(locations), malformed


def _on_centroid(place: Location) -> bool:
    return (place.lat, place.lon) in BLOCKLISTED_CENTROIDS


def _is_town(place: Location) -> bool:
    return place.geo_type in (3, 4) and place.lat is not None and not _on_centroid(place)


def _text_order(place: Location) -> tuple[int | float | str, ...]:
    """The first mention first. Where two names start at one character, the longer one: "New
    Delhi" holds "Delhi". The rest makes the answer the same for any order of the column."""
    lat, lon = place.lat or 0.0, place.lon or 0.0
    return (place.offset, -len(place.name), *place[:5], lat, lon, place.feature_id)


def towns_in_text_order(locations: Iterable[Location]) -> list[Location]:
    return sorted((place for place in locations if _is_town(place)), key=_text_order)


def counted_as(country: str) -> str:
    """The country that `country` counts as when we look for a witness."""
    return _COUNTED_WITH.get(country, country)


def names_another_place(country: str, town: Location, locations: Iterable[Location]) -> bool:
    """Does the text name a second place in `country`? The country's own name counts too."""
    same = counted_as(country)
    return any(
        counted_as(place.country) == same
        and place.name != town.name
        and (place.lat, place.lon) != (town.lat, town.lon)
        for place in locations
    )


def _as_written(place: Location) -> PrimaryLocation:
    lat, lon = (place.lat, place.lon) if place.geo_type in (3, 4) else (None, None)
    return PrimaryLocation(*place[:4], lat, lon, place.feature_id, place.offset, False)


def _stands_for(
    town: Location, usual_country: str, locations: Iterable[Location]
) -> PrimaryLocation | None:
    """Step 1: the place that GDELT's name stands for, or None if it is no place."""
    reading = TOWN_NAMES.get((town.name, ""))
    # A line for the outlets of one country, such as Cambridge in American reports. It gives way
    # when the text names another place in the country where GDELT puts the town.
    theirs = TOWN_NAMES.get((town.name, usual_country)) if usual_country else None
    if theirs and not names_another_place(town.country, town, locations):
        reading = _in_a_named_state(theirs, locations) if theirs.adm1[:2] == "US" else theirs
    if reading is None:
        return _as_written(town)
    if not reading.name:
        return None
    american = reading.adm1.startswith("US")
    geo_type = (2 if american else 5) if reading.lat is None else (3 if american else 4)
    return PrimaryLocation(
        geo_type, reading.name, reading.adm1[:2], reading.adm1, reading.lat, reading.lon,
        "", town.offset, False,
    )  # fmt: skip


def _in_a_named_state(town: Reading, locations: Iterable[Location]) -> Reading:
    """America has many towns of one name. If the text names states but not this town's, all we
    know is the state that it names first."""
    named = [place for place in locations if _AMERICAN_STATE.fullmatch(place.adm1)]
    if not named or town.adm1 in [place.adm1 for place in named]:
        return town
    first = min(named, key=_text_order)
    return Reading(", ".join(first.name.split(", ")[-2:]), first.adm1, None, None)


def _has_witness(
    place: PrimaryLocation, town: Location, usual_country: str, locations: Iterable[Location]
) -> bool:
    """Step 2: does anything but the name itself speak for this place?"""
    return (
        town.offset <= EARLY
        or usual_country == counted_as(place.country)
        or place.adm1 in SEATS_OF_GOVERNMENT
        or names_another_place(place.country, town, locations)
    )


def _select_area(locations: Iterable[Location]) -> PrimaryLocation | None:
    """Step 4: the first state, else the first country. A blocklisted centroid is a country."""
    ordered = sorted(locations, key=_text_order)
    for place in ordered:
        if place.geo_type in (2, 5) and place.adm1 and not _on_centroid(place):
            return _as_written(place)
    for place in ordered:
        if place.country and (place.geo_type == 1 or _on_centroid(place)):
            demoted = place.geo_type != 1
            return PrimaryLocation(
                1, place.name, place.country, "", None, None,
                "" if demoted else place.feature_id, place.offset, demoted,
            )  # fmt: skip
    return None


def select_primary(
    locations: Sequence[Location], usual_country: str = ""
) -> PrimaryLocation | None:
    """Apply the rule of the module docstring. `usual_country` is the country that the outlet's
    reports usually name. The rule also works without it."""
    towns = towns_in_text_order(locations)
    if not towns:
        return _select_area(locations)
    usual_country = counted_as(usual_country)
    for town in towns:
        place = _stands_for(town, usual_country, locations)
        if place is not None:
            return place if _has_witness(place, town, usual_country, locations) else None
    return None
