"""Break the pipeline on purpose, and check that nothing came of it.

    mise run chaos                      # the short one: 6 hours of files, a few minutes
    mise run chaos -- --full            # a day of files, more seeds
    mise run chaos -- --seeds 7         # one seed again, and nothing else

It makes a day of invented GDELT files, runs the real poller, workers and publisher over it once
undisturbed, and then once for every seed while it kills and freezes them (`control.py`). Every run
must end with the same rows and the same files as the undisturbed one, byte for byte, and break no
rule on the way (`verdict.py`). Then it runs broken versions of the pipeline and must catch each
(`mutants.py`). It exits 0 only if all of that holds, and only if it did break something: each kind
of process must have been killed, frozen and cut off from the database, and with `--full` every
place where one can die must have had its kill, but for the ones that `places.py` excuses. A night
that has missed one tries up to 12 more seeds first.

A seed is the whole of a run: with the same `--hours`, `--rows` and `--world` it kills the same
processes at the same places. The run of the first seed is made twice to show it.

It needs Docker, for PostgreSQL, and nothing from the internet.
"""

import argparse
import importlib.util
import json
import multiprocessing
import shutil
import sys
import tempfile
import time
from collections.abc import Sequence
from concurrent.futures import Future, ProcessPoolExecutor
from pathlib import Path
from typing import Any

from apps.worker.chaos import report
from apps.worker.chaos.control import Options, Result, run_one
from apps.worker.chaos.mutants import MUTANTS
from apps.worker.chaos.world import World

ROOT = Path(__file__).resolve().parents[3]

# Durability against a power cut is PostgreSQL's own matter and no run cuts the power.
SERVER = ("-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off")


def _sql_harness() -> Any:
    """The container and the migrations of the SQL tests, so the image is named in one place."""
    file = ROOT / "db" / "tests" / "pg" / "test_0001_ingest.py"
    spec = importlib.util.spec_from_file_location("globalens_sql_harness", file)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _numbers(text: str) -> list[int]:
    """`3,5,8` or `1-20`, or nothing."""
    found: list[int] = []
    for part in filter(None, text.split(",")):
        first, _, last = part.partition("-")
        found += range(int(first), int(last or first) + 1)
    if any(seed < 1 for seed in found):
        raise argparse.ArgumentTypeError("a seed is 1 or more; 0 is the undisturbed run")
    return found


def _arguments(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="mise run chaos --",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--full", action="store_true", help="a night: a day of files, and more seeds"
    )
    parser.add_argument("--hours", type=int, help="hours of files, 6 to 24")
    parser.add_argument("--rows", type=int, help="articles in a file, about")
    parser.add_argument("--world", type=int, default=1, help="the seed of the feed itself")
    parser.add_argument("--seeds", type=_numbers, help="such as 1-3,9")
    parser.add_argument("--outages", type=_numbers, help="seeds of the runs with long outages")
    parser.add_argument("--mutant-seeds", type=_numbers, help="seeds to try each broken version on")
    parser.add_argument("--jobs", type=int, default=2, help="runs at the same time")
    parser.add_argument("--folder", type=Path, help="keep every trace, log and store here")
    parser.add_argument("--summary", type=Path, help="append the summary to this Markdown file")
    parser.add_argument("--json", type=Path, help="write the figures here")
    given = parser.parse_args(argv)
    full: bool = given.full
    # Whoever names seeds of one kind wants those runs, and none of the other kinds.
    named = any(getattr(given, kind) is not None for kind in ("seeds", "outages", "mutant_seeds"))
    runs: dict[str, object] = {
        "seeds": list(range(1, 13)) if full else [1, 2, 3, 4],
        "outages": list(range(1, 5)) if full else [1],
        "mutant_seeds": [1, 2],
    }
    defaults: dict[str, object] = {
        "hours": 24 if full else 6,
        "rows": 120 if full else 40,
        **(dict.fromkeys(runs, ()) if named else runs),
    }
    for name, value in defaults.items():
        if getattr(given, name) is None:
            setattr(given, name, value)
    return given


def _more(seeds: Sequence[int], outages: Sequence[int]) -> list[list[tuple[str, Options]]]:
    """Runs for a night that has not killed at every place yet, with the numbers that come next."""
    if not (seeds and outages):
        return []
    return [
        [(f"seed {max(seeds) + n}", Options.chaos(max(seeds) + n)) for n in pair]
        + [
            (f"outage {max(outages) + n}", Options.chaos(max(outages) + n, outage=True))
            for n in pair
        ]
        for pair in ((1, 2), (3, 4), (5, 6))
    ]


def main(argv: Sequence[str] | None = None) -> int:
    given = _arguments(argv)
    began = time.monotonic()
    folder: Path = given.folder or Path(tempfile.mkdtemp(prefix="globalens-chaos-"))
    folder.mkdir(parents=True, exist_ok=True)
    shape = (given.world, given.hours, given.rows)
    world = World(*shape)

    plan: list[tuple[str, Options]] = [("clean", Options())]
    plan += [(f"seed {n}", Options.chaos(n)) for n in given.seeds]
    if given.seeds:
        plan.append((f"seed {given.seeds[0]}, again", Options.chaos(given.seeds[0])))
    plan += [(f"outage {n}", Options.chaos(n, outage=True)) for n in given.outages]
    plan += [
        (f"{mutant} {n}", Options.chaos(n, mutant=mutant))
        for mutant in MUTANTS
        for n in given.mutant_seeds
    ]

    harness = _sql_harness()
    results: dict[str, Result] = {}
    broken: dict[str, str] = {}
    context = multiprocessing.get_context("spawn")
    with (
        harness.disposable_server(*SERVER) as server,
        ProcessPoolExecutor(given.jobs, mp_context=context) as pool,
    ):
        for batch in (plan, *(_more(given.seeds, given.outages) if given.full else ())):
            if results and not report.spared(results.values()):
                break
            waiting: dict[str, Future[Result]] = {}
            for title, options in batch:
                database = harness.new_database(server)
                database.up()
                place = folder / title.replace(" ", "-").replace(",", "")
                waiting[title] = pool.submit(
                    run_one, shape, options, server.port, database.name, place
                )
            for title, future in waiting.items():
                try:
                    results[title] = future.result()
                except Exception as error:  # the summary must still be written
                    broken[title] = f"{type(error).__name__}: {error}"
                print(report.line(title, results.get(title), broken.get(title)), flush=True)

    judged = report.judge(
        world, results, broken, seconds=time.monotonic() - began, night=given.full
    )
    text = report.markdown(judged)
    print("\n" + text)
    if given.summary is not None:
        with given.summary.open("a", encoding="utf-8") as out:
            out.write(text + "\n")
    if given.json is not None:
        given.json.write_text(json.dumps(report.figures(judged), indent=2) + "\n")
    if given.folder is None and judged.good:
        shutil.rmtree(folder)
    else:
        print(f"Traces and logs: {folder}")
    return 0 if judged.good else 1


__all__ = ["main"]

if __name__ == "__main__":
    sys.exit(main())
