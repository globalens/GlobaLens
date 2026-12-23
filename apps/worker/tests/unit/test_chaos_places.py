"""The chaos harness's list of places to die is only worth something if it is complete.

This reads the worker's source and finds every function that makes a lasting effect: a statement
that writes, or an object PUT. Each must be in `places.EFFECTS`, with as many call sites as here.
Whoever adds one has to say where a process can now die, and what must then be true.
"""

import ast
import importlib
from collections import Counter
from pathlib import Path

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


def _writes(call: ast.Call, module: object, name: str) -> bool:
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
    if isinstance(text, ast.Constant):
        sql = str(text.value)
    elif isinstance(text, ast.Name):
        sql = getattr(module, text.id, "")  # empty: a parameter of one of the helpers
    else:
        return False
    return sql.split(None, 1)[:1] in (["insert"], ["update"], ["delete"], ["merge"])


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
                isinstance(node, ast.Call) and _writes(node, module, name)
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


def test_what_is_out_of_reach_is_a_place() -> None:
    assert set(places.OUT_OF_REACH) <= places.PLACES
    assert places.OVERTAKEN <= places.PLACES
