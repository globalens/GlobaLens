"""How many of GDELT's area rows find a polygon in the admin-polygon tiles (P1 task 18, Q16).

    uv run --no-sync python -I bench/geo_join.py --week "$GLOBALENS_FIXTURE_WEEK"
    uv run --no-sync python -I bench/geo_join.py --counts .data/basemap-build/week-areas.json

The washes (task 13) join the point shards' `areas` counts to the polygons of `geo/<hash>.pmtiles`
by GDELT's codes. A row whose code has no polygon is counted but draws no wash. This script
measures that share over real GKG files: every article's primary location, by the parser's own
rule (`gdelt.parse_gkg`), as the data plane publishes it. Country rows (Geo_Type 1) join the
`countries` layer; US-state and ADM1 rows (2 and 5) join `adm1`.

The polygon codes come from the `codes.json` that `packages/basemap/build/build.sh` writes to
`.data/basemap-build/`. Parsing a week takes a few minutes, so `--save-counts` keeps the counts
(codes and numbers only, no titles) for later runs with `--counts`. Real GKG files are never
committed, and neither are the counts: keep both outside the repository or under `.data/`.
"""

import argparse
import json
import os
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import NotRequired, TypedDict, cast

from gdelt import find_gkg_files, parse_gkg, read_gkg_bytes

LAYER_OF_KIND = {1: "countries", 2: "adm1", 5: "adm1"}
KIND_NAMES = {1: "country", 2: "US state", 5: "ADM1"}
DEFAULT_CODES = Path(".data/basemap-build/codes.json")


def count_file(path: Path) -> dict[str, int]:
    """Rows per `kind:code` for the area-level primary locations of one file."""
    counts: Counter[str] = Counter()
    for row in parse_gkg(read_gkg_bytes(path)).rows:
        primary = row.primary
        if primary is None or primary.is_point:
            continue
        code = primary.country if primary.geo_type == 1 else primary.adm1
        counts[f"{primary.geo_type}:{code}"] += 1
    return dict(counts)


def count_week(week: Path, workers: int) -> dict[str, int]:
    files = list(find_gkg_files([week]))
    if not files:
        raise SystemExit(f"no GKG files under {week}")
    total: Counter[str] = Counter()
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for done, counts in enumerate(pool.map(count_file, files, chunksize=4), start=1):
            total.update(counts)
            if done % 100 == 0:
                print(f"  {done}/{len(files)} files", file=sys.stderr)
    return dict(total)


class CodeIndex(TypedDict):
    countries: list[str]
    adm1: list[str]
    aliases: NotRequired[dict[str, dict[str, str]]]


def load_codes(path: Path) -> dict[str, set[str]]:
    data = cast("CodeIndex", json.loads(path.read_text(encoding="utf-8")))
    known = {"countries": set(data["countries"]), "adm1": set(data["adm1"])}
    for layer, aliases in data.get("aliases", {}).items():
        known[layer].update(alias for alias, target in aliases.items() if target in known[layer])
    return known


def report(counts: dict[str, int], codes: dict[str, set[str]], top: int) -> dict[str, object]:
    by_kind: dict[int, Counter[str]] = {kind: Counter() for kind in LAYER_OF_KIND}
    for key, rows in counts.items():
        kind_text, code = key.split(":", 1)
        kind = int(kind_text)
        if kind in by_kind:
            by_kind[kind][code] += rows
    result: dict[str, object] = {}
    for kind, rows_by_code in by_kind.items():
        known = codes[LAYER_OF_KIND[kind]]
        rows = sum(rows_by_code.values())
        joined = sum(n for code, n in rows_by_code.items() if code in known)
        missing = Counter({code: n for code, n in rows_by_code.items() if code not in known})
        result[KIND_NAMES[kind]] = {
            "rows": rows,
            "rows_with_polygon": joined,
            "share": round(joined / rows, 4) if rows else None,
            "codes": len(rows_by_code),
            "codes_with_polygon": sum(1 for code in rows_by_code if code in known),
            "largest_misses": missing.most_common(top),
        }
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--week", type=Path, help="a folder of GKG files (.gkg.csv.zip)")
    source.add_argument("--counts", type=Path, help="counts saved by an earlier --save-counts")
    parser.add_argument("--save-counts", type=Path, help="write the counts here (with --week)")
    parser.add_argument(
        "--codes", type=Path, default=DEFAULT_CODES, help=f"default: {DEFAULT_CODES}"
    )
    parser.add_argument("--top", type=int, default=15, help="how many missing codes to list")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    args = parser.parse_args(argv)

    if args.week is not None:
        counts = count_week(cast("Path", args.week), cast("int", args.workers))
        if args.save_counts is not None:
            save = cast("Path", args.save_counts)
            save.parent.mkdir(parents=True, exist_ok=True)
            save.write_text(json.dumps(counts, sort_keys=True) + "\n", encoding="utf-8")
    else:
        counts = cast(
            "dict[str, int]", json.loads(cast("Path", args.counts).read_text(encoding="utf-8"))
        )
    print(
        json.dumps(
            report(counts, load_codes(cast("Path", args.codes)), cast("int", args.top)), indent=2
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
