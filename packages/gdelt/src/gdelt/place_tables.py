"""The two small tables that the place rule reads (`gdelt.location`, ADR-0048).

`outlet_countries.tsv` holds one country for each outlet: the one that its reports name most,
compared with the reports of all outlets. It says what an outlet writes about, not where it sits.

`town_names.tsv` holds the names that GDELT reads wrongly, and what each one stands for. Most are
towns. People write it. A name is on it only if at least four in five of the headlines that we read
did not belong to GDELT's place. If four in five belong to one other place, the line gives that
place. Otherwise the line gives none, and the next town in the text is taken.

Some lines are only for the outlets of one country, or only for reports in some languages. A line
about a word that GDELT translates wrongly is for `translated` reports, or for the languages that
have the word. A line about another town of the same name in America is for reports in English. The
words that GDELT takes for a country have a line for every outlet, and always give no place.

`python -m gdelt.make_place_tables` makes both from a week of GDELT's files. The version of a
table is a fingerprint of its file, so no change can go unnoticed. Every facts file records the
versions that it was made with.
"""

from hashlib import sha256
from importlib.resources import files
from typing import NamedTuple

__all__ = ["OUTLET_COUNTRIES", "PLACE_TABLE_VERSIONS", "TOWN_NAMES", "Reading", "usual_country"]


class Reading(NamedTuple):
    """What a listed name stands for. An empty name: no place at all."""

    name: str
    adm1: str  # the code of the country and the state, as GDELT writes it
    lat: float | None  # None: only the state is known
    lon: float | None
    languages: str = ""  # the languages of the reports that the line is for; empty: every one

    def is_for(self, language: str) -> bool:
        if self.languages == "translated":
            return language != "eng"
        return not self.languages or language in self.languages.split()


def _read(table: str) -> tuple[str, list[list[str]]]:
    """A table's version, and its lines without the header."""
    data = files("gdelt").joinpath(f"{table}.tsv").read_bytes()
    _header, *lines = data.decode("utf-8").splitlines()
    return sha256(data).hexdigest()[:12], [line.split("\t") for line in lines]


def _reading(languages: str, name: str, adm1: str, lat: str, lon: str) -> Reading:
    return Reading(name, adm1, float(lat) if lat else None, float(lon) if lon else None, languages)


_outlets_version, _outlets = _read("outlet_countries")
_towns_version, _towns = _read("town_names")

OUTLET_COUNTRIES: dict[str, str] = {outlet: country for outlet, country in _outlets}
"""An outlet, as GDELT names it, and a FIPS country code."""

TOWN_NAMES: dict[tuple[str, str], Reading] = {
    (name, outlets): _reading(*rest) for name, outlets, *rest, _why in _towns
}
"""GDELT's full name of a town or a country, and the usual country of the outlets whose reports the
line is for. That country is empty when the line is for every outlet."""

PLACE_TABLE_VERSIONS = {"outlet_countries": _outlets_version, "town_names": _towns_version}


def usual_country(outlet: str) -> str:
    """The country that this outlet's reports name most, or "" for an outlet we do not know."""
    return OUTLET_COUNTRIES.get(outlet, "")
