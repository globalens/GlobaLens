"""The place rule, step by step (ADR-0048), on made-up reports and a made-up list of names."""

import pytest
from gdelt import PrimaryLocation, select_primary
from gdelt.location import EARLY, Location
from gdelt.place_tables import Reading
from hypothesis import given
from hypothesis import strategies as st

LATE = EARLY + 1

LIST = {
    # name in GDELT, usual country of the outlets
    ("Carter, Kent, United Kingdom", ""): Reading("", "", None, None),  # a person
    ("Ohio, Kentucky, United States", ""): Reading("Ohio, United States", "USOH", None, None),
    ("Bavaria, Hessen, Germany", ""): Reading("Bavaria, Germany", "GM02", None, None),
    ("Lakeside, Ohio, United States", ""): Reading("Lakeside, Ohio", "USOH", 41.54, -82.75),
    ("Cambridge, Cambridgeshire, United Kingdom", "US"): Reading(
        "Cambridge, Massachusetts, United States", "USMA", 42.37, -71.11
    ),
    # a translation error in Dutch reports
    ("London, London, City Of, United Kingdom", "NL"): Reading(
        "Rotterdam, Zuid-Holland, Netherlands", "NL11", 51.92, 4.5
    ),
    # a broadcaster in Chinese reports
    ("Phoenix, Arizona, United States", "CH"): Reading("", "", None, None),
}

POINTS = {
    "Carter, Kent, United Kingdom": (3, "UKG5", 51.2, 0.7),
    "Ohio, Kentucky, United States": (3, "USKY", 37.4, -86.9),
    "Bavaria, Hessen, Germany": (4, "GM05", 50.1, 8.9),
    "Lakeside, Ohio, United States": (3, "USOH", 39.9, -82.4),
    "Cambridge, Cambridgeshire, United Kingdom": (4, "UKC3", 52.2, 0.12),
    "London, London, City Of, United Kingdom": (4, "UKH9", 51.5, -0.12),
    "Phoenix, Arizona, United States": (3, "USAZ", 33.4, -112.1),
    "Baltimore, Maryland, United States": (3, "USMD", 39.29, -76.61),
    "Boston, Massachusetts, United States": (3, "USMA", 42.36, -71.06),
    "Washington, District Of Columbia, United States": (3, "USDC", 38.9, -77.04),
    "Brussels, Bruxelles-Capitale, Belgium": (4, "BE11", 50.83, 4.33),
    "Lyon, Rhone-Alpes, France": (4, "FRB9", 45.75, 4.85),
    "Paris, Ile-De-France, France": (4, "FRA8", 48.87, 2.33),
    "Shenzhen, Guangdong, China": (4, "CH30", 22.5, 114.1),
    "Hong Kong, Hong Kong (General), Hong Kong": (4, "HK00", 22.28, 114.15),
    "Ramallah, West Bank (General), West Bank": (4, "WE00", 31.9, 35.2),
    "Jerusalem, Israel (General), Israel": (4, "IS00", 31.77, 35.23),
    "Ohio, United States": (2, "USOH", 40.37, -82.78),
    "District Of Columbia, United States": (2, "USDC", 38.9, -77.03),
    "Bayern, Germany": (5, "GM02", 49.0, 11.5),
    "France": (1, "FR", 46.0, 2.0),
    "United Kingdom": (1, "UK", 54.0, -4.0),
}


@pytest.fixture(autouse=True)
def made_up_list(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("gdelt.location.TOWN_NAMES", LIST)


def named(start: str, offset: int) -> Location:
    """GDELT's entry for the one place above whose name begins with `start`."""
    (name,) = [name for name in POINTS if name.startswith(start)]
    geo_type, adm1, lat, lon = POINTS[name]
    return Location(geo_type, name, adm1[:2], adm1, "", lat, lon, "1", offset)


def place_of(*places: tuple[str, int], outlet: str = "") -> str | None:
    """The start of the chosen place's name. `outlet` is the outlet's usual country."""
    primary = select_primary([named(*place) for place in places], outlet)
    return None if primary is None else primary.name.split(",")[0]


def primary_of(*places: tuple[str, int], outlet: str = "") -> PrimaryLocation:
    primary = select_primary([named(*place) for place in places], outlet)
    assert primary is not None
    return primary


# Step 1: what a name stands for


def test_a_name_that_is_no_place_gives_way_to_the_next_town() -> None:
    assert place_of(("Carter", 10), ("Lyon", 90), ("Paris", 95)) == "Lyon"


def test_a_name_that_is_no_place_never_becomes_its_country() -> None:
    assert place_of(("Carter", 10), ("United Kingdom", 20), outlet="UK") is None


def test_a_state_s_name_is_only_a_state() -> None:
    ohio = primary_of(("Ohio, K", 10))
    assert (ohio.geo_type, ohio.name, ohio.country, ohio.adm1) == (
        2,
        "Ohio, United States",
        "US",
        "USOH",
    )
    bavaria = primary_of(("Bavaria", 10))
    assert (bavaria.geo_type, bavaria.country, bavaria.adm1) == (5, "GM", "GM02")
    for state in (ohio, bavaria):
        assert state.lat is None and state.lon is None and not state.is_point


def test_a_town_at_the_wrong_spot_moves_to_the_right_one() -> None:
    lakeside = primary_of(("Lakeside", 10))
    assert (lakeside.geo_type, lakeside.adm1, lakeside.lat, lakeside.lon) == (
        3,
        "USOH",
        41.54,
        -82.75,
    )


def test_a_namesake_is_read_by_the_outlet_s_usual_country() -> None:
    assert primary_of(("Cambridge", 10), outlet="US").adm1 == "USMA"
    assert primary_of(("Cambridge", 10), outlet="UK").adm1 == "UKC3"
    assert primary_of(("Cambridge", 10), outlet="FR").adm1 == "UKC3"
    assert primary_of(("Cambridge", 10)).adm1 == "UKC3"  # an outlet that we do not know


def test_a_namesake_stays_where_the_text_names_a_second_place() -> None:
    assert primary_of(("Cambridge", 10), ("London", 90), outlet="US").adm1 == "UKC3"
    assert primary_of(("Cambridge", 10), ("United Kingdom", 90), outlet="US").adm1 == "UKC3"


def test_an_american_namesake_goes_to_the_first_state_that_the_text_names() -> None:
    maryland = primary_of(("Cambridge", 10), ("Phoenix", 90), ("Baltimore", 50), outlet="US")
    assert (maryland.geo_type, maryland.name, maryland.adm1, maryland.lat) == (
        2,
        "Maryland, United States",
        "USMD",
        None,
    )
    ohio = primary_of(("Cambridge", 90), ("Ohio, U", 10), outlet="US")
    assert (ohio.geo_type, ohio.name, ohio.adm1) == (2, "Ohio, United States", "USOH")


def test_an_american_namesake_stays_where_the_text_names_its_own_state() -> None:
    assert place_of(("Cambridge", 10), ("Baltimore", 50), ("Boston", 90), outlet="US") == (
        "Cambridge"
    )


def test_the_capital_is_not_a_state_that_the_text_names() -> None:
    for capital in ("Washington", "District"):
        assert primary_of(("Cambridge", 10), (capital, 50), outlet="US").adm1 == "USMA"


def test_a_translation_error_is_corrected_in_that_country_s_reports_only() -> None:
    assert place_of(("London", 10), outlet="NL") == "Rotterdam"
    assert place_of(("London", 10), outlet="FR") == "London"
    assert place_of(("London", 10), ("Cambridge", 90), outlet="NL") == "London"
    assert place_of(("Phoenix", 10), ("Lyon", 90), outlet="CH") == "Lyon"
    assert place_of(("Phoenix", 10), outlet="CH") is None


# Steps 2 and 3: a town needs a witness


def test_a_town_that_nothing_else_speaks_for_is_no_place() -> None:
    assert place_of(("Lyon", LATE)) is None
    assert place_of(("Lyon", LATE), outlet="GM") is None


def test_one_witness_is_enough() -> None:
    assert place_of(("Lyon", LATE), outlet="FR") == "Lyon"  # the outlet
    assert place_of(("Lyon", LATE), ("Paris", LATE + 9)) == "Lyon"  # another town
    assert place_of(("Lyon", LATE), ("France", LATE + 9)) == "Lyon"  # the country's own name
    assert place_of(("Lyon", EARLY)) == "Lyon"  # an early mention


def test_the_town_s_own_name_is_no_second_place() -> None:
    lyon = named("Lyon", LATE)
    for again in (
        lyon._replace(offset=LATE + 9),
        lyon._replace(offset=LATE + 9, lat=45.0),  # one name at two points
        lyon._replace(offset=LATE + 9, name="Lyons, Rhone-Alpes, France"),  # one point, two names
    ):
        assert select_primary([lyon, again]) is None


def test_a_seat_of_government_needs_no_witness() -> None:
    assert place_of(("Washington", LATE)) == "Washington"
    assert place_of(("Brussels", LATE)) == "Brussels"


def test_without_a_witness_neither_the_country_nor_a_later_town_steps_in() -> None:
    assert place_of(("Lyon", LATE), ("Cambridge", LATE + 9), ("Bayern", 20), outlet="UK") is None


def test_a_corrected_place_needs_a_witness_too() -> None:
    assert place_of(("Bavaria", LATE)) is None
    assert place_of(("Bavaria", LATE), outlet="GM") == "Bavaria"


def test_some_codes_count_as_one_country_but_a_place_keeps_its_own() -> None:
    shenzhen = primary_of(("Shenzhen", LATE), ("Hong Kong", LATE + 9))
    assert (shenzhen.country, shenzhen.adm1) == ("CH", "CH30")
    ramallah = primary_of(("Ramallah", LATE), outlet="IS")
    assert (ramallah.country, ramallah.adm1) == ("WE", "WE00")
    assert place_of(("Jerusalem", LATE), ("Ramallah", LATE + 9)) == "Jerusalem"


# The whole rule

REPORTS = st.lists(
    st.builds(named, st.sampled_from(sorted(POINTS)), st.integers(0, 2 * EARLY)), max_size=8
)
OUTLETS = st.sampled_from(["", "US", "UK", "FR", "NL", "CH", "IS"])


@given(REPORTS, OUTLETS, st.randoms())
def test_the_order_of_the_entries_changes_nothing(
    report: list[Location], outlet: str, random: object
) -> None:
    shuffled = list(report)
    random.shuffle(shuffled)  # type: ignore[attr-defined]
    assert select_primary(report, outlet) == select_primary(shuffled, outlet)


@given(REPORTS, OUTLETS)
def test_a_point_is_in_the_text_or_on_the_list(report: list[Location], outlet: str) -> None:
    primary = select_primary(report, outlet)
    if primary is None or not primary.is_point:
        return
    spots = {(place.name, place.lat, place.lon) for place in report if place.geo_type in (3, 4)}
    spots |= {(right.name, right.lat, right.lon) for right in LIST.values()}
    assert (primary.name, primary.lat, primary.lon) in spots


@given(REPORTS, OUTLETS)
def test_a_report_that_names_a_town_never_becomes_a_country(
    report: list[Location], outlet: str
) -> None:
    primary = select_primary(report, outlet)
    if any(place.geo_type in (3, 4) for place in report):
        assert primary is None or primary.geo_type != 1
    else:
        assert primary is not None or not report
