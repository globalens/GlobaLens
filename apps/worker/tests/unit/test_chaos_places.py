"""The chaos harness's list of places to die is only worth something if it is complete.

This reads the worker's source and finds every function that makes a lasting effect: a statement
that writes, or an object PUT. Each must be in `places.EFFECTS`, with as many call sites as here.
Whoever adds one has to say where a process can now die, and what must then be true.
"""

import ast
import importlib
from collections import Counter
from pathlib import Path

import pytest

from apps.worker.chaos import places

SOURCE = Path(__file__).resolve().parents[2] / "src" / "worker"

# Modules that write and that no process of the running pipeline calls: the store itself, and what
# runs by hand or on a timer of its own. The harness does not attack them.
APART = {"store", "r2", "ledger.journal", "recovery", "guard", "backup"}

# Two helpers write what their callers give them, so the caller is the function that counts.
HELPERS = {("ledger.fence", "_commit"), ("ledger.aside", "_write")}

SITES = {
    "aside.lease": 1, "aside.mend": 2, "aside.put_off": 1, "aside.restore": 1,
    "fence.enlist": 1, "fence.lease": 1, "fence.release": 1, "fence.to_aside": 1,
    "fence.to_dead": 1, "fence.to_fetched": 1, "fence.to_gap": 2, "fence.to_loaded": 1,
    "fence.to_verified": 1,
    "publish._expose": 1, "publish.commit": 2, "publish.run_pass": 2, "publish.set_aside": 1,
    "publish.take_seq": 1,
    "tier1._keep": 1, "tier1.walk": 2,
}  # fmt: skip


def _leftmost(node: ast.expr) -> ast.expr:
    while isinstance(node, ast.BinOp):
        node = node.left
    return node


def _writes(call: ast.Call, module: object, name: str, caller: str) -> bool:
    function = call.func
    if isinstance(function, ast.Name):
        return (name, function.id) in HELPERS
    if not isinstance(function, ast.Attribute):
        return False
    if function.attr in ("put", "put_pointer_if"):
        return isinstance(function.value, ast.Name) and function.value.id == "store"
    if function.attr not in ("execute", "executemany") or not call.args:
        return False
    text = _leftmost(call.args[0])
    if (name, caller) in HELPERS:
        return False  # its callers count
    if isinstance(text, ast.Constant):
        sql = str(text.value)
    else:
        sql = getattr(module, text.id, "") if isinstance(text, ast.Name) else ""
    if name in APART:
        return sql.split(None, 1)[:1] in (["insert"], ["update"], ["delete"], ["merge"])
    return places.writes(sql)  # which refuses what it cannot tell, an empty statement too


def _effects() -> dict[str, Counter[str]]:
    found: dict[str, Counter[str]] = {}
    for path in sorted(SOURCE.rglob("*.py")):
        name = ".".join(path.relative_to(SOURCE).with_suffix("").parts)
        if name.split(".")[-1].startswith("__"):
            continue
        module = importlib.import_module(f"worker.{name}")
        for function in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(function, ast.FunctionDef):
                continue
            count = sum(
                isinstance(node, ast.Call) and _writes(node, module, name, function.name)
                for node in ast.walk(function)
            )
            if count:
                found.setdefault(name, Counter())[f"{name.split('.')[-1]}.{function.name}"] += count
    return found


def test_every_function_that_writes_is_in_the_list() -> None:
    found = _effects()
    pipeline = {name: counts for name, counts in found.items() if name not in APART}
    assert set(pipeline) == {"ledger.fence", "ledger.aside", "ledger.publish", "ledger.tier1"}
    assert dict(sum(pipeline.values(), Counter[str]())) == SITES
    assert set(SITES) == {function for role in places.EFFECTS.values() for function in role}


def test_every_effect_ends_and_begins_a_place() -> None:
    pairs = [
        (place.role, *place.name.split(" -> ")) for place in places.PLACES if " -> " in place.name
    ]
    for role, functions in places.EFFECTS.items():
        effects = {effect for named in functions.values() for effect in named}
        assert {following for r, _, following in pairs if r == role} == effects
        assert {last for r, last, _ in pairs if r == role} - {"start", "fenced"} == effects


def test_what_a_night_may_leave_out_is_a_short_list_of_places() -> None:
    assert set(places.NOT_KILLED) <= places.PLACES
    assert len(places.NOT_KILLED) == 16  # one more is a decision, not a habit
    assert set(places.NOT_KILLED) <= places.RARE <= places.PLACES
    assert places.OVERTAKEN <= places.PLACES


@pytest.mark.parametrize(
    ("statement", "writes"),
    [
        ("select 1 from ingest.interval for update skip locked", False),
        ("set transaction isolation level read committed", False),
        ("with a as (select stamp from ingest.interval for no key update) select 1", False),
        ("  update ingest.interval\n set state = 'gap'", True),
        ("insert into ingest.interval (stream, stamp) values (1, 2)", True),
        ("merge into ingest.interval i using (select 1) s on true when matched then delete", True),
    ],
)
def test_a_statement_says_whether_it_writes(statement: str, writes: bool) -> None:
    assert places.writes(statement) is writes


@pytest.mark.parametrize(
    "statement",
    [
        "",
        "call ingest.sweep()",
        "copy ingest.interval from stdin",
        "select ingest.sweep()",
        "select * from ingest.sweep (1)",
        "with gone as (delete from ingest.interval returning *) select * from gone",
        "WITH new AS (INSERT INTO ingest.interval (stream) VALUES (1)) SELECT 1",
    ],
)
def test_a_statement_that_does_not_say_is_refused(statement: str) -> None:
    with pytest.raises(places.Unlisted):
        places.writes(statement)
