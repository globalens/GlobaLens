"""The model of the lease protocol and its table in WALKTHROUGH.md still name this code.

The model itself is checked by TLC on GitHub's machines (ledger/spec/check.py). This test needs no
TLC. It keeps the bridge between the model and the code from falling down unseen.
"""

import inspect
import re
from dataclasses import dataclass
from importlib import import_module
from pathlib import Path

import pytest
import worker.ledger
from worker.ledger.spec import check

LEDGER = Path(worker.ledger.__file__).parent
SPEC = LEDGER / "spec"
MODEL = (SPEC / "lease.tla").read_text(encoding="utf-8")

PROCESS_ENDS = {"WorkerDies", "PublisherDies"}
NOT_BUILT = {"Replicate", "Promote", "StartOnPromoted"}

LEFT_OUT = {
    "aside.delay": "how long a repair waits; the model has no lengths of time",
    "aside.run_one": "a lease and its walk, which the model takes step by step",
    "fence.clock": "reads the time",
    "fence.newest_stamp": "reads, for the poller",
    "fence.unlisted": "reads, for the poller",
    "publish.lock": "left out on purpose: safety must not rest on it",
    "publish.run": "a lock and a pass, which the model takes step by step",
    "publish.unlock": "as publish.lock",
}


def _definition(name: str) -> str:
    """The text of one definition of the model, up to the next empty line."""
    found = re.search(rf"^{name}(?:\(\w+\))? ==(.*?)\n\n", MODEL, re.M | re.S)
    assert found is not None, f"the model does not define {name}"
    return found[1]


def _actions(step: str = "Next") -> set[str]:
    found: set[str] = set()
    for line in _definition(step).splitlines():
        if (match := re.match(r"\s*\\/ (?:\\E [^:]*: )?(\w+)", line)) is None:
            continue
        name = match[1]
        found |= _actions(name) if name.endswith("Step") else {name}
    return found


def _table() -> dict[str, str]:
    """Each action in the walkthrough's table, with what its second column says."""
    text = (LEDGER / "WALKTHROUGH.md").read_text(encoding="utf-8")
    _, _, after = text.partition("| Action | Function | What happens |\n")
    rows: dict[str, str] = {}
    for line in after.splitlines()[1:]:
        if not line.startswith("|"):
            break
        action, functions = (cell.strip() for cell in line.split("|")[1:3])
        name = action.strip("`")
        assert name not in rows, f"{name} is in the table twice"
        rows[name] = functions
    return rows


TABLE = _table()
NAMED = sorted({name for cell in TABLE.values() for name in re.findall(r"`([\w.]+)`", cell)})


def test_the_table_has_every_action_of_the_model_and_no_other() -> None:
    assert set(TABLE) == _actions()
    assert len(TABLE) > 20


@pytest.mark.parametrize("name", NAMED)
def test_every_function_in_the_table_exists(name: str) -> None:
    module, _, function = name.partition(".")
    assert inspect.isfunction(getattr(import_module(f"worker.ledger.{module}"), function, None))


def test_an_action_without_a_function_says_why() -> None:
    without = {action: cell for action, cell in TABLE.items() if "`" not in cell}
    assert without == {
        **dict.fromkeys(PROCESS_ENDS, "none: the process ends"),
        **dict.fromkeys(NOT_BUILT, "not built (Phase 2)"),
    }


def test_every_public_function_is_in_the_model_or_left_out_with_a_reason() -> None:
    public = {
        f"{short}.{name}"
        for short in ("aside", "fence", "publish")
        for name, function in inspect.getmembers(
            import_module(f"worker.ledger.{short}"), inspect.isfunction
        )
        if not name.startswith("_") and function.__module__ == f"worker.ledger.{short}"
    }
    named = {name for name in NAMED if name in public}
    assert named | set(LEFT_OUT) == public
    assert not named & set(LEFT_OUT)


@dataclass(frozen=True)
class Settings:
    """What one run file tells TLC to do."""

    files: int
    workers: int
    publishers: int
    trouble: int
    promotions: int
    off: frozenset[str]  # the rules that are taken away
    checks: frozenset[str]
    fair: bool = False  # only with fair scheduling does anything have to end
    mirrors: bool = True  # skip mirror images, which TLC must not do for a run about an end


RULES = {
    "TokenCheck",
    "EpochCheck",
    "PassCheck",
    "PointerCheck",
    "KeepOldRow",
    "ListOnlyFreeRows",
    "LeaseEnds",
    "NumberFirst",
}

SAFETY = frozenset(
    {
        "NoIntervalIsCommittedTwice",
        "StaleTokenNeverChangesARow",
        "TheHolderFindsTheRowAsItLeftIt",
        "StaleEpochNeverChangesARow",
        "OlderPassNeverWritesAfterANewer",
        "EveryPublishedFileIsShown",
        "ListingNeverChangesUnderALease",
        "RowsAreWellFormed",
        "ThePointerNeverGoesBack",
    }
)
END = frozenset({"NoIntervalIsLost"})
TODAY = frozenset({"EpochCheck"})  # the one rule that today's code does not have
PHASE_2 = frozenset[str]()


def _broken(
    prop: str, *rules: str, files: int = 2, workers: int = 2, publishers: int = 2, trouble: int = 2
) -> Settings:
    """Today's rules without `rules`, and only the property that has to fail."""
    off, checks = TODAY | set(rules), frozenset({prop})
    return Settings(files, workers, publishers, trouble, 0, off, checks)


def _promoted(prop: str) -> Settings:
    """Today's rules with a promotion added."""
    return Settings(1, 2, 2, 2, 1, TODAY, frozenset({prop}))


RUNS = {
    "today": Settings(2, 2, 2, 4, 0, TODAY, SAFETY),
    "today-ends": Settings(2, 2, 2, 2, 0, TODAY, END, fair=True, mirrors=False),
    "promotion": Settings(1, 2, 2, 3, 1, PHASE_2, SAFETY),
    "promotion-ends": Settings(1, 2, 2, 2, 1, PHASE_2, END, fair=True, mirrors=False),
    "no-token-check": _broken("TheHolderFindsTheRowAsItLeftIt", "TokenCheck"),
    "no-epoch-check": _promoted("StaleEpochNeverChangesARow"),
    "no-epoch-in-pointer": _promoted("ThePointerNeverGoesBack"),
    "no-pass-check": _broken("OlderPassNeverWritesAfterANewer", "PassCheck"),
    "no-pointer-check": _broken("ThePointerNeverGoesBack", "PointerCheck"),
    "read-before-number": _broken("EveryPublishedFileIsShown", "NumberFirst"),
    "list-again-resets": _broken(
        "NoIntervalIsCommittedTwice", "KeepOldRow", files=1, workers=1, publishers=1, trouble=0
    ),
    "listing-under-a-lease": _broken("ListingNeverChangesUnderALease", "ListOnlyFreeRows"),
    "lease-never-ends": Settings(
        1, 2, 2, 2, 0, TODAY | {"LeaseEnds"}, END, fair=True, mirrors=False
    ),
}


def _settings(name: str) -> Settings:
    """Read a run file. A section or a constant that this does not know is an error."""
    parts: dict[str, list[str]] = {}
    lines: list[str] = []
    for line in (SPEC / f"{name}.cfg").read_text(encoding="utf-8").splitlines():
        if line.startswith("\\*"):
            continue
        if line.startswith("  "):
            lines.append(line.strip())
            continue
        section, _, value = line.partition(" ")
        assert section not in parts, f"{section} twice"
        lines = parts[section] = [value] if value else []
    assert set(parts) <= {"SPECIFICATION", "CONSTANTS", "SYMMETRY", "INVARIANTS", "PROPERTIES"}

    constants = dict(line.split(" = ") for line in parts["CONSTANTS"])
    assert len(constants) == len(parts["CONSTANTS"]), "a constant twice"
    sizes = {
        kind: len(set(constants.pop(kind).strip("{}").split(", ")))
        for kind in ("Intervals", "Workers", "Publishers")
    }
    trouble, promotions = int(constants.pop("MaxTrouble")), int(constants.pop("MaxEpoch"))
    assert set(constants) == RULES
    assert set(constants.values()) <= {"TRUE", "FALSE"}
    assert parts.get("SYMMETRY", ["Alike"]) == ["Alike"]
    return Settings(
        files=sizes["Intervals"],
        workers=sizes["Workers"],
        publishers=sizes["Publishers"],
        trouble=trouble,
        promotions=promotions,
        off=frozenset(rule for rule, value in constants.items() if value == "FALSE"),
        checks=frozenset(parts.get("INVARIANTS", []) + parts.get("PROPERTIES", [])),
        fair={"Spec": False, "FairSpec": True}[parts["SPECIFICATION"][0]],
        mirrors="SYMMETRY" in parts,
    )


def test_check_py_runs_every_run_file() -> None:
    files = {file.stem for file in SPEC.glob("*.cfg")}
    assert files == {*check.MUST_HOLD, *check.MUST_FAIL} == set(RUNS)


@pytest.mark.parametrize("name", sorted(RUNS))
def test_a_run_file_has_its_bounds_its_rules_and_its_properties(name: str) -> None:
    assert _settings(name) == RUNS[name]


def test_a_broken_run_expects_the_property_that_it_checks() -> None:
    for name, expected in check.MUST_FAIL.items():
        assert RUNS[name].checks == {expected}, name


def test_every_property_is_defined_and_in_the_walkthrough() -> None:
    walkthrough = (LEDGER / "WALKTHROUGH.md").read_text(encoding="utf-8")
    for name in SAFETY | END:
        assert re.search(rf"^{name} ==", MODEL, re.M), name
        assert f"| `{name}` |" in walkthrough or name == "RowsAreWellFormed", name


@pytest.mark.parametrize(
    ("output", "violated"),
    [
        ("Error: Invariant NoIntervalIsCommittedTwice is violated.", "NoIntervalIsCommittedTwice"),
        ("Error: Action property ThePointerNeverGoesBack is violated.", "ThePointerNeverGoesBack"),
        ("Error: Temporal properties were violated.", "NoIntervalIsLost"),
        ("java.lang.OutOfMemoryError", "nothing: TLC did not finish"),
        ("", "nothing: TLC did not finish"),
    ],
)
def test_only_a_named_violation_counts_as_one(output: str, violated: str) -> None:
    run = check.Run("today", output, 1.0)
    assert run.violated == violated
    assert not run.right
