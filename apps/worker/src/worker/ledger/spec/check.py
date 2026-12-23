"""Check the model of the lease protocol with TLC, the TLA+ model checker.

    python3 check.py --jar /path/to/tla2tools.jar

CI runs this on every pull request (job `lease-model` in .github/workflows/ci.yml, ADR-0047).
It needs Java 11 or later, the jar and nothing else: no package of this repository.

Two kinds of runs, one file each beside this one:

- Runs that must hold: TLC tries every state and finds nothing wrong.
- Runs that must fail: one rule of the protocol is taken away, and TLC has to find a violation of
  the one property that the rule is for. A model that cannot fail proves nothing.

Every action of the model must also have happened in a run that holds. An action that never can
would make the model say less than it seems to.
"""

import argparse
import os
import re
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent

LIMIT_SECONDS = 480
"""No run may take longer. The runs go side by side and the job stops after ten minutes, so this
leaves room for a slow machine and still prints what TLC said."""

MUST_HOLD = ("today", "today-ends", "promotion", "promotion-ends")

MUST_FAIL = {
    "no-token-check": "TheHolderFindsTheRowAsItLeftIt",
    "no-epoch-check": "StaleEpochNeverChangesARow",
    "no-epoch-in-pointer": "ThePointerNeverGoesBack",
    "no-pass-check": "OlderPassNeverWritesAfterANewer",
    "no-pointer-check": "ThePointerNeverGoesBack",
    "read-before-number": "EveryPublishedFileIsShown",
    "list-again-resets": "NoIntervalIsCommittedTwice",
    "listing-under-a-lease": "ListingNeverChangesUnderALease",
    "lease-never-ends": "NoIntervalIsLost",
}

_HOLDS = "Model checking completed. No error has been found."
_VIOLATED = re.compile(r"^Error: (?:Invariant|Action property) (\w+) is violated", re.M)
_LOST = "Temporal properties were violated."  # TLC does not say which; those runs name one
_STATES = re.compile(r"^(\d+) states generated, (\d+) distinct states found, 0 states left", re.M)
_STEP = re.compile(r"^State \d+: <(\w+)", re.M)
_ACTION = re.compile(r"^<(\w+) line [^>]*of module lease[^>]*>: (\d+):(\d+)", re.M)


@dataclass(frozen=True)
class Run:
    name: str
    output: str
    seconds: float

    @property
    def violated(self) -> str | None:
        """The property that TLC found violated, or None if it found nothing at all wrong."""
        found = _VIOLATED.search(self.output)
        if found is not None:
            return found[1]
        if _LOST in self.output:
            return "NoIntervalIsLost"
        if _HOLDS in self.output and _STATES.search(self.output):
            return None
        return "nothing: TLC did not finish"

    @property
    def right(self) -> bool:
        return self.violated == MUST_FAIL.get(self.name)

    @property
    def size(self) -> str:
        """How much TLC looked at. A step is one way to go from one state to another."""
        found = _STATES.search(self.output)
        return f"{int(found[2]):,} states and {int(found[1]):,} steps" if found else "nothing"

    def steps(self) -> list[str]:
        return _STEP.findall(self.output)

    def actions(self) -> dict[str, int]:
        """How often each action happened, from TLC's last coverage report."""
        found = _ACTION.findall(self.output)
        return {name: int(total) for name, _, total in found if name != "Init"}


def check(name: str, jar: Path, threads: int) -> Run:
    began = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="tlc-") as scratch:
        # TLC unpacks its own modules into the temporary folder, and two runs must not share one.
        command = ["java", f"-Djava.io.tmpdir={scratch}", "-XX:+UseParallelGC", "-Xmx3g"]
        command += ["-cp", str(jar), "tlc2.TLC"]
        command += ["-config", f"{name}.cfg", "-metadir", scratch]
        command += ["-workers", str(threads if name in MUST_HOLD else 1)]
        if name in MUST_HOLD:
            command += ["-coverage", "1"]
        try:
            output = subprocess.run(
                [*command, "lease.tla"],
                cwd=HERE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                check=False,
                timeout=LIMIT_SECONDS,
            ).stdout
        except subprocess.TimeoutExpired as late:
            seen = (late.stdout or b"").decode(errors="replace")
            output = f"stopped after {LIMIT_SECONDS} s\n{seen[-3000:]}"
    return Run(name, output, time.monotonic() - began)


def report(run: Run) -> None:
    expected = MUST_FAIL.get(run.name)
    says = f"{'ok ' if run.right else 'BAD'} {run.name} ({run.seconds:.0f} s): "
    if run.right and expected is None:
        says += f"holds in {run.size}"
    elif run.right:
        says += f"fails at {expected}, as it must\n      {' > '.join(run.steps())}"
    else:
        says += f"expected {expected or 'no violation'}, found {run.violated or 'no violation'}"
        says += f"\n{run.output}"
    print(says, flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("--jar", type=Path, required=True, help="tla2tools.jar, version 1.7.4")
    parser.add_argument("names", nargs="*", help="only these runs, such as `today`")
    arguments = parser.parse_args()
    jar = arguments.jar.resolve()
    names = arguments.names or [*MUST_HOLD, *MUST_FAIL]
    unknown = set(names) - {*MUST_HOLD, *MUST_FAIL}
    if unknown or not jar.is_file():
        parser.error(f"no such run: {sorted(unknown)}" if unknown else f"no file at {jar}")

    cores = os.cpu_count() or 1
    runs: list[Run] = []
    with ThreadPoolExecutor(max_workers=cores) as pool:
        started = [pool.submit(check, name, jar, max(1, cores // 2)) for name in names]
        for done in as_completed(started):
            runs.append(done.result())
            report(runs[-1])
    bad = [run.name for run in runs if not run.right]

    happened: dict[str, int] = {}
    for run in runs:
        for action, times in run.actions().items():
            happened[action] = happened.get(action, 0) + times
    never = sorted(action for action, times in happened.items() if times == 0)
    if not arguments.names:
        if never or not happened:
            print(f"BAD actions that never happened: {never or 'no report from TLC'}")
            bad.append("actions")
        else:
            print(f"ok  each of the {len(happened)} actions happened")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
