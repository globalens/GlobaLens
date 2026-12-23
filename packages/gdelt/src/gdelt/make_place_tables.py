"""Make the two tables of the place rule from a week of GDELT's own files (ADR-0048).

    uv run --no-sync python -m gdelt.make_place_tables WEEK

WEEK is a folder with GKG files as GDELT publishes them (`.gkg.csv.zip`), English and translated.
Take a whole week: an outlet writes about other things on a Sunday than on a Monday.

- `outlet_countries.tsv` comes from the files. Every outlet gets the country whose share of its
  reports is furthest above that country's share of all reports. Words that GDELT takes for a
  country do not count; the other table says which.
- `town_names.tsv` is a list that people write. This script checks it against the files, and fills
  in the state and the point of a right place that GDELT knows. To add a name, add its line, run
  the script and read the change.

The same files always give the same tables. They are never committed, so this runs where they are
kept. The exit code is 0 only if no line of the list needs a look.
"""

import argparse
import os
import sys
from collections import Counter
from collections.abc import Iterable, Sequence
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import NamedTuple

from gdelt.files import find_gkg_files, read_gkg_bytes
from gdelt.location import towns_in_text_order, without_misread_countries
from gdelt.parse import parse_gkg

__all__ = ["ENOUGH", "Counts", "check_towns", "count", "main", "outlet_countries"]

ENOUGH = 3
"""A country that fewer of an outlet's reports name says too little about the outlet."""

TABLES = Path(__file__).parent


class Counts(NamedTuple):
    days: set[str]
    reports: Counter[str]  # by outlet
    naming: Counter[tuple[str, str]]  # reports by outlet and by country that they name
    towns: dict[str, tuple[str, str, str]]  # GDELT's name of a town: its state code and point
    countries: set[str]  # every name of a country
    states: set[str]  # every state code


def count(paths: Iterable[Path]) -> Counts:
    """What the reports in these GKG files name."""
    counts = Counts(set(), Counter(), Counter(), {}, set(), set())
    for path in paths:
        for row in parse_gkg(read_gkg_bytes(path)).rows:
            counts.days.add(f"{row.stamp:%Y-%m-%d}")
            counts.reports[row.outlet] += 1
            places = without_misread_countries(row.locations, row.lang.code if row.lang else "")
            for country in {place.country for place in places if place.country}:
                counts.naming[row.outlet, country] += 1
            counts.countries.update(place.name for place in row.locations if place.geo_type == 1)
            counts.states.update(place.adm1 for place in row.locations)
            for town in towns_in_text_order(row.locations):
                counts.towns[town.name] = (town.adm1, str(town.lat), str(town.lon))
    return counts


def _count_all(paths: Sequence[Path], processes: int) -> Counts:
    total = Counts(set(), Counter(), Counter(), {}, set(), set())
    with ProcessPoolExecutor(processes) as pool:
        for counts in pool.map(count, [[path] for path in paths], chunksize=4):
            for whole, part in zip(total, counts, strict=True):
                whole.update(part)  # type: ignore[arg-type]
    return total


def outlet_countries(counts: Counts) -> dict[str, str]:
    """For every outlet, the country that its reports name most, compared with all reports."""
    everywhere: Counter[str] = Counter()
    for (_outlet, country), reports in counts.naming.items():
        everywhere[country] += reports
    best: dict[str, tuple[float, str]] = {}
    for (outlet, country), reports in counts.naming.items():
        if outlet and reports >= ENOUGH:
            above = reports / counts.reports[outlet] - everywhere[country] / counts.reports.total()
            if above > 0:
                best[outlet] = max(best.get(outlet, (0.0, "")), (above, country))
    return {outlet: country for outlet, (_above, country) in sorted(best.items())}


def check_towns(lines: Iterable[str], counts: Counts) -> tuple[list[str], list[str]]:
    """The list with the states and points that GDELT knows, and the lines to look at."""
    rows = [line.split("\t") for line in lines]
    misread = {name for name, outlets, *_ in rows if not outlets}
    checked: list[str] = []
    look_at: list[str] = []
    for name, outlets, languages, right, state, lat, lon, why in rows:
        if name not in counts.towns and name not in counts.countries:
            look_at.append(f"{name}: no report names it")
        if right in counts.towns and right not in misread:
            state, lat, lon = counts.towns[right]
        elif right and state not in counts.states:
            look_at.append(f"{name}: GDELT does not know {right}, nor the state code {state!r}")
        checked.append("\t".join((name, outlets, languages, right, state, lat, lon, why)))
    return sorted(checked), look_at


def _write(table: Path, header: str, lines: Iterable[str]) -> None:
    table.write_text("\n".join([header, *lines, ""]), encoding="utf-8", newline="\n")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m gdelt.make_place_tables")
    parser.add_argument("week", type=Path, help="a folder with a week of GKG files")
    parser.add_argument("--processes", type=int, default=os.cpu_count(), metavar="N")
    parser.add_argument("--tables", type=Path, default=TABLES, help="the folder of the tables")
    args = parser.parse_args(argv)
    counts = _count_all(list(find_gkg_files([args.week])), args.processes)
    outlets = outlet_countries(counts)
    header = (
        "outlet\tcountry that its reports name most, compared with all outlets; not where it sits"
        f" (FIPS code; GDELT, {min(counts.days)} to {max(counts.days)})"
    )
    _write(args.tables / "outlet_countries.tsv", header, map("\t".join, outlets.items()))
    towns = args.tables / "town_names.tsv"
    header, *lines = towns.read_text(encoding="utf-8").splitlines()
    checked, look_at = check_towns(lines, counts)
    _write(towns, header, checked)
    print(f"{len(outlets)} outlets, {len(checked)} lines about names")
    print("\n".join(look_at), file=sys.stderr)
    return 1 if look_at else 0


if __name__ == "__main__":
    sys.exit(main())
