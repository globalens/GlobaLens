"""Score the listed crises by the rules in prereg.md and print every share the report uses.

Run: python3 lab/p3-severity/score.py
crises.csv holds one row per crisis, with figures read from public files on 21 December 2026.
"""

import csv
from pathlib import Path

ROWS = list(csv.DictReader(Path(__file__).with_name("crises.csv").open(encoding="utf-8")))
HARM = {"ipc": "hunger", "unhcr": "displacement", "killed": "violence"}


def num(row, key):
    return int(row[key] or 0)


def figures(row, *, days=90, floor=False, small_country=True, ipc=True, unhcr=True):
    """The kinds of figure that make this crisis scorable."""
    people, dead = (1, 1) if floor else (10_000, 25)
    found = set()
    if num(row, f"killed_{days}") >= dead:
        found.add("killed")
    hunger = num(row, "ipc_people") + (num(row, "ipc_only_180") if days == 180 else 0)
    if ipc and hunger >= people:
        found.add("ipc")
    placed = small_country or row["unhcr_small_country_rule"] != "yes"
    if unhcr and placed and num(row, "unhcr_people") >= people:
        found.add("unhcr")
    if num(row, f"sensor_{days}") >= people:
        found.add("sensor")
    return found


def share(label, rows, weight="one", **rule):
    def w(row):
        return num(row, "entries") if weight == "entries" else 1

    hit = sum(w(r) for r in rows if figures(r, **rule))
    total = sum(w(r) for r in rows)
    print(f"{label:<58} {hit:>2} of {total:<2} {100 * hit / total:3.0f}%")


def by_kind(column, **rule):
    share("  sudden and conflict", [r for r in ROWS if r[column] != "chronic"], **rule)
    share("  chronic", [r for r in ROWS if r[column] == "chronic"], **rule)


def main():
    share("All listed crises", ROWS)
    by_kind("kind")
    share("  each list entry counted (no deduplication)", ROWS, weight="entries")
    print("\nHunger caused by weather counted as chronic")
    by_kind("kind_if_weather_hunger_is_chronic")
    print("\nWithout the IPC hunger counts")
    share("All listed crises", ROWS, ipc=False)
    by_kind("kind", ipc=False)
    print("\nUCDP deaths alone (the plan's Phase 3 sources)")
    share("All listed crises", ROWS, ipc=False, unhcr=False)
    by_kind("kind", ipc=False, unhcr=False)
    print("\nSensitivity, one change at a time")
    share("  window of 180 days", ROWS, days=180)
    share("  floor of 1 person or 1 death", ROWS, floor=True)
    share("  no small-country rule", ROWS, small_country=False)
    found = {r["crisis"]: figures(r) for r in ROWS}
    affected = {c for c, f in found.items() if f & {"ipc", "unhcr"}}
    killed = {c for c, f in found.items() if "killed" in f}
    sensor = {c for c, f in found.items() if "sensor" in f}
    print("\nHow many crises each measure can score")
    print(f"  affected {len(affected)}, killed {len(killed)}, sensors {len(sensor)}")
    print(f"  affected and killed {len(affected & killed)}")
    print(f"  all three (n for G2) {len(affected & killed & sensor)}")
    main_harm = [r for r in ROWS if r["main_harm"] in {HARM.get(f) for f in found[r["crisis"]]}]
    print(f"  main harm measured {len(main_harm)} of {len(ROWS)}")
    print("  not scorable:", "; ".join(c for c, f in found.items() if not f))


if __name__ == "__main__":
    main()
