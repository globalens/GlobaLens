"""The two tables of the place rule, and the script that makes them (ADR-0048)."""

import re
from hashlib import sha256
from importlib.resources import files
from pathlib import Path

import pytest
from gdelt import PLACE_TABLE_VERSIONS
from gdelt.location import counted_as
from gdelt.make_place_tables import ENOUGH, main
from gdelt.place_tables import OUTLET_COUNTRIES, usual_country


def lines_of(table: str) -> list[list[str]]:
    text = files("gdelt").joinpath(f"{table}.tsv").read_text(encoding="utf-8")
    return [line.split("\t") for line in text.splitlines()[1:]]


TOWNS = lines_of("town_names")


# The list of misread names, as it is in the repository


def test_every_line_says_what_the_name_stands_for_and_why() -> None:
    for name, outlets, right, state, lat, lon, why in TOWNS:
        assert re.fullmatch(r"[^,]+, .+", name), name  # GDELT's full name: town, state, country
        assert why, name
        assert re.fullmatch(r"([A-Z]{2})?", outlets), name
        assert re.fullmatch(r"[A-Z]{2}[A-Z0-9]{2}" if right else "", state), name
        assert bool(lat) == bool(lon) and (right or not lat), name
        assert not lat or (abs(float(lat)) <= 90 and abs(float(lon)) <= 180), name


def test_a_line_for_some_outlets_uses_the_country_that_the_rule_looks_up() -> None:
    for name, outlets, *_ in TOWNS:
        assert outlets == counted_as(outlets), name


def test_no_name_has_two_answers() -> None:
    keys = [(name, outlets) for name, outlets, *_ in TOWNS]
    assert keys == sorted(set(keys))
    for_all = {name for name, outlets in keys if not outlets}
    assert not for_all & {name for name, outlets in keys if outlets}


def test_a_right_place_is_the_same_place_on_every_line() -> None:
    places: dict[str, tuple[str, str, str]] = {}
    for _, _, right, state, lat, lon, _ in TOWNS:
        assert places.setdefault(right, (state, lat, lon)) == (state, lat, lon), right


# The outlets


def test_an_outlet_has_one_country_and_an_unknown_one_has_none() -> None:
    lines = lines_of("outlet_countries")
    assert [outlet for outlet, _ in lines] == sorted(OUTLET_COUNTRIES)
    assert all(re.fullmatch(r"[A-Z]{2}", country) for _, country in lines)
    outlet, country = lines[0]
    assert usual_country(outlet) == country
    assert usual_country("nobody-knows.example") == usual_country("") == ""


def test_a_version_is_a_fingerprint_of_the_file() -> None:
    for table, version in PLACE_TABLE_VERSIONS.items():
        data = files("gdelt").joinpath(f"{table}.tsv").read_bytes()
        assert version == sha256(data).hexdigest()[:12]


# The script, on a made-up week

FRANCE = "1#France#FR#FR##46#2#FR#12"
GERMANY = "1#Germany#GM#GM##51#9#GM#20"
UNITED_STATES = "1#United States#US#US##39.828175#-98.5795#US#33"
LYON = "4#Lyon, Rhone-Alpes, France#FR#FRB9#69#45.75#4.85#-1445171#58"
LYONS_WRONG = "4#Lyons, Hessen, Germany#GM#GM05#1#50.5#9.1#-1#58"


def report(number: int, outlet: str, *places: str) -> bytes:
    columns = [""] * 27
    columns[0] = f"20260301120000-{number}"
    columns[1] = "20260301120000"
    columns[2] = "1"
    columns[3] = outlet
    columns[4] = f"https://{outlet}/{number}"
    columns[10] = ";".join(places)
    columns[15] = "-2.5,1.5,4,5.5,20,0.5,310"
    return "\t".join(columns).encode() + b"\n"


@pytest.fixture
def week(tmp_path: Path) -> Path:
    """Every report names the United States. North also names France, and South Germany."""
    folder = tmp_path / "week"
    folder.mkdir()
    for file in range(ENOUGH):
        rows = [
            report(0, "north.example", UNITED_STATES, FRANCE, LYON),
            report(1, "south.example", UNITED_STATES, GERMANY, LYONS_WRONG),
            report(2, "small.example", UNITED_STATES, *([FRANCE] if file else [])),
        ]
        (folder / f"2026030112{file}000.gkg.csv").write_bytes(b"".join(rows))
    return folder


def run(week: Path, *towns: str) -> tuple[int, list[str], list[str]]:
    """The exit code, the outlet table and the town list after a run."""
    tables = week.parent
    (tables / "town_names.tsv").write_text("\n".join(["header", *towns, ""]), encoding="utf-8")
    code = main([str(week), "--processes", "1", "--tables", str(tables)])
    outlets, names = (
        (tables / f"{table}.tsv").read_text(encoding="utf-8").splitlines()
        for table in ("outlet_countries", "town_names")
    )
    assert names[0] == "header"
    assert "not where it sits" in outlets[0] and "2026-03-01" in outlets[0]
    return code, outlets[1:], names[1:]


def test_an_outlet_gets_the_country_that_it_names_more_than_the_others_do(week: Path) -> None:
    code, outlets, _ = run(week)
    # Small names France in fewer than three reports, and the United States like the others do.
    assert (code, outlets) == (0, ["north.example\tFR", "south.example\tGM"])


def test_the_list_takes_the_state_and_the_point_that_gdelt_knows(week: Path) -> None:
    listed = "Lyons, Hessen, Germany\t\tLyon, Rhone-Alpes, France\t\t\t\ta wrong spot"
    code, _, names = run(week, listed)
    assert (code, names) == (
        0,
        ["Lyons, Hessen, Germany\t\tLyon, Rhone-Alpes, France\tFRB9\t45.75\t4.85\ta wrong spot"],
    )


def test_a_point_that_gdelt_itself_gets_wrong_stays_as_people_wrote_it(week: Path) -> None:
    listed = "\t".join(("Lyon, Rhone-Alpes, France", "", "Lyon, Rhone-Alpes, France", "FRB9"))
    code, _, names = run(week, f"{listed}\t45.76\t4.84\ta wrong spot")
    assert (code, names) == (0, [f"{listed}\t45.76\t4.84\ta wrong spot"])


def test_the_script_points_at_lines_that_cannot_be_right(
    week: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    code, _, names = run(
        week,
        "Lyons, Hessen, Germany\t\tParis, France\tXX99\t48.87\t2.33\ta made-up state code",
        "Nowhere, France\t\t\t\t\t\ta name that no report has",
    )
    assert code == 1 and len(names) == 2
    assert "Nowhere, France: no report names it" in capsys.readouterr().err
