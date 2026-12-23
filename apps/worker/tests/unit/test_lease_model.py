"""The model of the lease protocol and its table in WALKTHROUGH.md still name this code.

The model itself is checked by TLC on GitHub's machines (ledger/spec/check.py). This test needs no
TLC. It keeps the bridge between the model and the code from falling down unseen.
"""

import inspect
import re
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


def test_every_run_is_checked_and_a_broken_one_checks_only_its_property() -> None:
    assert {file.stem for file in SPEC.glob("*.cfg")} == {*check.MUST_HOLD, *check.MUST_FAIL}
    for name, expected in check.MUST_FAIL.items():
        text = (SPEC / f"{name}.cfg").read_text(encoding="utf-8")
        checked = re.split(r"^(?:INVARIANTS|PROPERTIES)$", text, flags=re.M)[1:]
        assert [part.split() for part in checked] == [[expected]], name


def test_every_property_is_checked_by_a_run_that_must_hold() -> None:
    held = "".join((SPEC / f"{name}.cfg").read_text(encoding="utf-8") for name in check.MUST_HOLD)
    for name in set(check.MUST_FAIL.values()):
        assert re.search(rf"^  {name}$", held, re.M), name
        assert re.search(rf"^{name} ==", MODEL, re.M), name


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
