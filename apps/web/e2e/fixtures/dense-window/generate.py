"""A synthetic point window large enough for the Lens readout's meter worker.

The readout prepares its outlet index in a worker once a window holds WORKER_ROWS rows
(apps/web/src/lens/live-meter.ts). This writes 33,000 invented city reports through the
publisher: half near the synthetic city at 30° E, 20° N and half spread over the globe, from
512 invented outlets in six source languages. Nothing here is a real headline.

The browser server runs it into each run's temporary data directory, so no shard is committed:

    uv run --no-sync python apps/web/e2e/fixtures/dense-window/generate.py <data-dir>

The immutable objects go under live/ and the pointer to dense-window/now.json. A second, small
window in light-ladder/now.json has one place each with 1, 10, 100 and 1,000 reports, for the check
that a more covered place is never drawn dimmer (city-lights.spec.ts). A third window in
lonely-village/now.json has a crowd of 12,000 places around a capital, and one village with a single
report an ocean away, for the check that the crowd never hides the village. A fourth window in
click-targets/now.json has four places, for the checks that a click takes the nearest light,
that the globe hides what is behind it, and that the flat map goes on across the date line. A fifth
window in one-city/now.json has reports from London alone, for the check that the pin and the names
on the map keep clear of each other. A sixth window in beside-city/now.json has them 18 km north of
London, for the check that a pin there leaves the city its name.
"""

import math
import sys
from datetime import UTC, datetime
from pathlib import Path

from gdelt import Stream, parse_gkg
from worker import dataplane, lake
from worker.dataplane import DataPlane, Interval
from worker.ledger.keys import lake_keys
from worker.store import MemoryStore

STAMP = datetime(2026, 11, 30, 0, 0, tzinfo=UTC)
ROWS = 33_000
OUTLETS = 512
# Four places in the open South Atlantic, away from labels and the 15-degree grid.
LADDER = [(-27.0, 1), (-19.0, 10), (-11.0, 100), (-3.0, 1000)]
LADDER_LATITUDE = -22.0
VILLAGE = (-19.0, LADDER_LATITUDE)
CROWD = 12_000
# On the equator: two neighbours in the open Atlantic, a lone place in the open Pacific, and one just
# west of the date line.
TARGETS = [(-25.0, 0.0), (-24.2, 0.0), (-140.0, 0.0), (179.9913, 0.0)]
# Where GDELT puts London.
CITY = (-0.1167, 51.5)
BESIDE_CITY = (-0.1167, 51.66)
LANGUAGES = ["eng", "ara", "hin", "tha", "jpn", "heb"]


def coordinates(rows: int) -> list[tuple[float, float]]:
    """The same linear congruential sequence as the Lens readout gate (lens-readout.spec.ts)."""
    seed = 221116

    def random() -> float:
        nonlocal seed
        seed = (seed * 1664525 + 1013904223) % 2**32
        return seed / 2**32

    points = []
    for row in range(rows):
        if row % 2:
            points.append((random() * 4 - 2 + 30, random() * 4 - 2 + 20))
        else:
            points.append((random() * 360 - 180, math.degrees(math.asin(random() * 2 - 1))))
    return points


def crowd_and_village() -> list[tuple[float, float]]:
    """A crowd within 12 degrees of 30° E, 20° N, a capital in it, and the village far away."""
    side = math.ceil(math.sqrt(CROWD))
    crowd = [
        (30 + 24 * (n % side / side - 0.5), 20 + 24 * (n // side / side - 0.5))
        for n in range(CROWD)
    ]
    return [*crowd, *([(30.0, 20.0)] * 1000), VILLAGE]


def source_row(number: int, code: str, longitude: float, latitude: float) -> bytes:
    translated = code != "eng"
    outlet = f"desk-{number % OUTLETS}.example"
    fields = [""] * 27
    fields[0] = f"20261130000000-{'T' if translated else ''}{number}"
    fields[1] = "20261130000000"
    fields[2] = "1"
    fields[3] = outlet
    fields[4] = f"https://{outlet}/dense/{number}"
    fields[10] = f"4#Synthetic place {number}#XX#XX01##{latitude:.4f}#{longitude:.4f}#{number}#1"
    if translated:
        fields[25] = f"srclc:{code};eng:fixture"
    return "\t".join(fields).encode()


def write_window(out: Path, name: str, places: list[tuple[float, float]]) -> None:
    rows = [
        (number, LANGUAGES[number % len(LANGUAGES)], longitude, latitude)
        for number, (longitude, latitude) in enumerate(places, start=1)
    ]
    store = MemoryStore()
    intervals = []
    for stream in Stream:
        lines = [
            source_row(*row) for row in rows if (row[1] == "eng") == (stream == Stream.ENGLISH)
        ]
        parsed = parse_gkg(b"\n".join(lines) + b"\n")
        assert len(parsed.rows) == len(lines)
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = lake_keys(stream, STAMP, facts, display)
        store.put(facts_key, facts)
        store.put(display_key, display)
        intervals.append(Interval(stream, STAMP, facts_key, STAMP))
    plane = DataPlane(dataplane.lake_reader(store.get)).plan(
        seq=1, now=STAMP, ready=intervals, published=[]
    )
    for key, data in [(p.key, p.data) for p in plane.puts]:
        file = out / key.removeprefix("cdn/")
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_bytes(data)
    pointer = out / name / "now.json"
    pointer.parent.mkdir(exist_ok=True, parents=True)
    pointer.write_bytes(plane.now)


def main(out: Path) -> None:
    write_window(out, "dense-window", coordinates(ROWS))
    ladder = [(longitude, LADDER_LATITUDE) for longitude, reports in LADDER for _ in range(reports)]
    write_window(out, "light-ladder", ladder)
    write_window(out, "lonely-village", crowd_and_village())
    write_window(out, "click-targets", TARGETS)
    write_window(out, "one-city", [CITY] * 40)
    write_window(out, "beside-city", [BESIDE_CITY] * 40)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
