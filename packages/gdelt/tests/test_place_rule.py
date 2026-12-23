"""The place rule, step by step (ADR-0048), on made-up reports and a made-up list of names."""

import pytest
from gdelt import PrimaryLocation, select_primary
from gdelt.location import EARLY, Location, counted_as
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
        "Cambridge, Massachusetts, United States", "USMA", 42.37, -71.11, "eng"
    ),
    # a translation error in Dutch reports
    ("London, London, City Of, United Kingdom", "NL"): Reading(
        "Rotterdam, Zuid-Holland, Netherlands", "NL11", 51.92, 4.5, "translated"
    ),
    # a broadcaster in Chinese reports
    ("Phoenix, Arizona, United States", "CH"): Reading("", "", None, None, "translated"),
    ("Dnipro, Ukraine (General), Ukraine", ""): Reading(
        "Dnipro, Dnipropetrovs'ka Oblast', Ukraine", "UP04", 48.46, 35.04
    ),
    ("Suede", ""): Reading("", "", None, None),  # a leather
    ("Albion", ""): Reading("", "", None, None),  # a football club
    ("Chile", ""): Reading("", "", None, None, "jpn zho"),  # a character of other words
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
    "Stockholm, Stockholms Lan, Sweden": (4, "SW26", 59.33, 18.05),
    "Belgrade, Serbia (General), Serbia": (4, "RI00", 44.82, 20.47),
    "Dnipro, Ukraine (General), Ukraine": (4, "UP00", 49.0, 32.0),
    "Kherson, Khersons'ka Oblast', Ukraine": (4, "UP08", 46.64, 32.61),
    "Springfield, United States (General), United States": (3, "US00", 39.8, -89.6),
    "Hong Kong, Hong Kong (General), Hong Kong": (4, "HK00", 22.28, 114.15),
    "Ramallah, West Bank (General), West Bank": (4, "WE00", 31.9, 35.2),
    "Jerusalem, Israel (General), Israel": (4, "IS00", 31.77, 35.23),
    "Ohio, United States": (2, "USOH", 40.37, -82.78),
    "District Of Columbia, United States": (2, "USDC", 38.9, -77.03),
    "Bayern, Germany": (5, "GM02", 49.0, 11.5),
    "France": (1, "FR", 46.0, 2.0),
    "Sweden": (1, "SW", 62.0, 15.0),
    "Suede": (1, "SW", 62.0, 15.0),
    "Chile": (1, "CI", -30.0, -71.0),
    "Albion": (1, "UK", 54.0, -4.0),
    "Puerto Rico": (1, "RQ", 18.25, -66.5),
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


def place_of(*places: tuple[str, int], outlet: str = "", language: str = "eng") -> str | None:
    """The start of the chosen place's name. `outlet` is the outlet's usual country."""
    primary = select_primary([named(*place) for place in places], outlet, language)
    return None if primary is None else primary.name.split(",")[0]


def primary_of(
    *places: tuple[str, int], outlet: str = "", language: str = "eng"
) -> PrimaryLocation:
    primary = select_primary([named(*place) for place in places], outlet, language)
    assert primary is not None
    return primary


# Step 1: what a name stands for


def test_a_name_that_is_no_place_gives_way_to_the_next_town() -> None:
    assert place_of(("Carter", 10), ("Lyon", 90), ("Paris", 95)) == "Lyon"


def test_a_name_that_is_no_place_does_not_speak_for_its_country() -> None:
    assert place_of(("Carter", 10), outlet="UK") is None
    assert place_of(("Carter", 10), ("United Kingdom", 20), outlet="UK") == "United Kingdom"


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


def test_the_capital_and_a_town_without_a_state_name_no_state() -> None:
    for nothing in ("Washington", "District", "Springfield"):
        assert primary_of(("Cambridge", 10), (nothing, 50), outlet="US").adm1 == "USMA"


def test_an_american_namesake_is_read_in_english_reports_only() -> None:
    assert primary_of(("Cambridge", 10), outlet="US", language="spa").adm1 == "UKC3"


def test_a_translation_error_is_corrected_in_that_country_s_translated_reports_only() -> None:
    assert place_of(("London", 10), outlet="NL", language="nld") == "Rotterdam"
    assert place_of(("London", 10), outlet="NL") == "London"  # nothing was translated
    assert place_of(("London", 10), outlet="FR", language="fra") == "London"
    assert place_of(("London", 10), ("Cambridge", 90), outlet="NL", language="nld") == "London"
    assert place_of(("Phoenix", 10), ("Lyon", 90), outlet="CH", language="zho") == "Lyon"
    assert place_of(("Phoenix", 10), outlet="CH", language="zho") is None
    assert place_of(("Phoenix", 10), outlet="CH", language="") is None  # an unknown language


def test_dnipro_is_the_city_at_the_start_of_a_report_and_the_river_after_that() -> None:
    assert place_of(("Dnipro", 100), outlet="UP") == "Dnipro"
    assert place_of(("Dnipro", 101), outlet="UP") is None
    assert place_of(("Dnipro", 101), ("Kherson", LATE), outlet="UP") == "Kherson"


def test_a_word_that_gdelt_takes_for_a_country_counts_nowhere() -> None:
    assert place_of(("Suede", 10)) is None
    assert place_of(("Suede", 10), outlet="SW") is None
    assert place_of(("Suede", 10), ("France", 90)) == "France"
    assert place_of(("Stockholm", LATE), ("Suede", 10)) is None  # no witness either
    assert place_of(("Stockholm", LATE), ("Sweden", LATE + 9)) == "Stockholm"


def test_such_a_word_does_not_hold_a_namesake_where_gdelt_puts_it() -> None:
    assert primary_of(("Cambridge", 10), ("Albion", 90), outlet="US").adm1 == "USMA"


def test_a_word_can_be_a_country_in_one_language_and_not_in_another() -> None:
    for language in ("zho", "jpn"):
        assert place_of(("Chile", 10), language=language) is None
    for language in ("spa", "eng", ""):
        assert place_of(("Chile", 10), language=language) == "Chile"


# Step 2: a town needs a witness


def test_a_town_that_nothing_else_speaks_for_is_no_place() -> None:
    assert place_of(("Lyon", LATE)) is None
    assert place_of(("Lyon", LATE), outlet="GM") is None


def test_one_witness_is_enough() -> None:
    assert place_of(("Lyon", LATE), outlet="FR") == "Lyon"  # the outlet
    assert place_of(("Lyon", LATE), ("Paris", LATE + 9)) == "Lyon"  # another town
    assert place_of(("Lyon", LATE), ("France", LATE + 9)) == "Lyon"  # the country's own name
    assert place_of(("Lyon", EARLY)) == "Lyon"  # an early mention


def test_early_means_the_first_250_characters() -> None:
    assert place_of(("Lyon", 250)) == "Lyon" and place_of(("Lyon", 251)) is None
    assert place_of(("France", 250)) == "France" and place_of(("France", 251)) is None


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


def test_without_a_witness_no_later_town_steps_in() -> None:
    assert place_of(("Cambridge", LATE + 9), outlet="UK") == "Cambridge"
    assert place_of(("Lyon", LATE), ("Cambridge", LATE + 9), outlet="UK") is None


def test_a_corrected_place_needs_a_witness_too() -> None:
    assert place_of(("Bavaria", LATE)) is None
    assert place_of(("Bavaria", LATE), outlet="GM") == "Bavaria"


def test_some_codes_count_as_one_country_but_a_place_keeps_its_own() -> None:
    shenzhen = primary_of(("Shenzhen", LATE), ("Hong Kong", LATE + 9))
    assert (shenzhen.country, shenzhen.adm1) == ("CH", "CH30")
    ramallah = primary_of(("Ramallah", LATE), outlet="IS")
    assert (ramallah.country, ramallah.adm1) == ("WE", "WE00")
    assert place_of(("Jerusalem", LATE), ("Ramallah", LATE + 9)) == "Jerusalem"


def test_an_outlet_s_own_code_counts_as_the_same_country_too() -> None:
    assert place_of(("Shenzhen", LATE), outlet="HK") == "Shenzhen"
    assert place_of(("Shenzhen", LATE), outlet="MC") == "Shenzhen"
    assert place_of(("Belgrade", LATE), outlet="RB") == "Belgrade"
    assert place_of(("Puerto Rico", LATE), outlet="US") == "Puerto Rico"


# Step 3: so does a state or a country


def test_a_country_that_nothing_speaks_for_is_no_place() -> None:
    assert place_of(("France", LATE)) is None
    assert place_of(("France", LATE), outlet="GM") is None
    assert place_of(("France", LATE), outlet="FR") == "France"  # the outlet
    assert place_of(("France", EARLY)) == "France"  # an early mention


def test_the_first_state_comes_before_the_first_country() -> None:
    assert place_of(("France", 10), ("Ohio, U", 90), ("Bayern", 50)) == "Bayern"
    assert place_of(("United Kingdom", 50), ("France", 10)) == "France"


def test_the_first_country_stays_when_it_is_named_early() -> None:
    assert place_of(("France", 10), ("United Kingdom", 90), outlet="UK") == "France"
    assert place_of(("France", 10), ("Bayern", 90), outlet="FR") == "Bayern"


def test_without_a_witness_the_outlet_s_country_steps_in_and_then_an_early_one() -> None:
    late_state = ("Bayern", LATE)
    home = ("United Kingdom", LATE + 9)
    assert place_of(late_state, ("France", 10), home, outlet="UK") == "United Kingdom"
    assert place_of(late_state, ("France", 10), home, outlet="IS") == "France"
    assert place_of(late_state, home, outlet="IS") is None
    # The state would come first if it had a witness.
    assert place_of(late_state, ("France", 10), home, outlet="GM") == "Bayern"


def test_a_headline_whose_town_has_no_witness_can_still_have_a_country() -> None:
    assert place_of(("Lyon", LATE), ("United Kingdom", LATE + 9), outlet="UK") == "United Kingdom"
    assert place_of(("Lyon", LATE), ("Bayern", 20)) == "Bayern"
    assert place_of(("Lyon", LATE), ("Bayern", LATE + 9)) is None
    assert place_of(("Bavaria", LATE), ("France", 20)) == "France"  # a state from our list


# The whole rule

REPORTS = st.lists(
    st.builds(named, st.sampled_from(sorted(POINTS)), st.integers(0, 2 * EARLY)), max_size=8
)
OUTLETS = st.sampled_from(["", "US", "UK", "FR", "NL", "CH", "IS"])
LANGUAGES = st.sampled_from(["", "eng", "nld", "zho"])


@given(REPORTS, OUTLETS, LANGUAGES, st.randoms())
def test_the_order_of_the_entries_changes_nothing(
    report: list[Location], outlet: str, language: str, random: object
) -> None:
    shuffled = list(report)
    random.shuffle(shuffled)  # type: ignore[attr-defined]
    assert select_primary(report, outlet, language) == select_primary(shuffled, outlet, language)


@given(REPORTS, OUTLETS, LANGUAGES)
def test_a_point_is_in_the_text_or_on_the_list(
    report: list[Location], outlet: str, language: str
) -> None:
    primary = select_primary(report, outlet, language)
    if primary is None or not primary.is_point:
        return
    spots = {(place.name, place.lat, place.lon) for place in report if place.geo_type in (3, 4)}
    spots |= {(right.name, right.lat, right.lon) for right in LIST.values()}
    assert (primary.name, primary.lat, primary.lon) in spots


@given(REPORTS, OUTLETS, LANGUAGES)
def test_a_state_or_a_country_is_named_early_or_is_the_outlet_s_own(
    report: list[Location], outlet: str, language: str
) -> None:
    primary = select_primary(report, outlet, language)
    if primary is None or primary.is_point or primary.name in {r.name for r in LIST.values()}:
        return
    assert primary.offset <= EARLY or counted_as(primary.country) == outlet
