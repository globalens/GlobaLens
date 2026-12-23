"""Broken versions of the pipeline that the harness must catch.

Each one is a small edit of the real source, made in memory when a process of the run imports the
module. The file on disk is never touched. An edit names the exact text it replaces and that text
must occur once: when the code moves on, the edit fails loudly instead of quietly doing nothing.
"""

import sys
from collections.abc import Sequence
from dataclasses import dataclass
from importlib.abc import MetaPathFinder
from importlib.machinery import ModuleSpec, SourceFileLoader
from importlib.util import find_spec
from pathlib import Path
from types import CodeType, ModuleType

__all__ = ["MUTANTS", "Mutant", "edited", "install"]


@dataclass(frozen=True, slots=True)
class Mutant:
    name: str
    what: str  # what is broken, for the summary
    module: str
    edits: tuple[tuple[str, str], ...]


_FENCE = Mutant(
    "no-fence",
    "the fence check removed: a commit no longer names its lease's token",
    "worker.ledger.fence",
    (("   and lease_token = %(token)s\n   and state = %(from)s", "   and state = %(from)s"),),
)

# Tier 1 has no roll-up table yet; Phase 2 brings the first. What the plan's mutant is about
# exists all the same in the publisher: the hourly roll-up of the shards is sealed by a receipt in
# `publish_pass.objects`, written in the transaction that marks the intervals. Here it is written
# after that transaction instead.
_ROLLUP = Mutant(
    "split-rollup",
    "the hourly roll-up's receipt written outside the transaction that publishes its files",
    "worker.ledger.publish",
    (
        (
            "            if conn.execute(_FINISH + PUBLISH_WHERE, values).rowcount != 1:\n"
            "                raise _Fenced\n",
            "        if conn.execute(_FINISH + PUBLISH_WHERE, values).rowcount != 1:\n"
            "            raise _Fenced\n",
        ),
    ),
)

_POINTER = Mutant(
    "now-first",
    "now.json written before the newest shard that it leads to",
    "worker.ledger.publish",
    (
        (
            "    objects = plane.passing(",
            "    held_back: list[tuple[str, bytes]] = []\n    objects = plane.passing(",
        ),
        (
            "            store.put(put.key, put.data)\n",
            '            if put.kind == "points":\n'
            "                held_back.append((put.key, put.data))\n"
            "            else:\n"
            "                store.put(put.key, put.data)\n",
        ),
        (
            "    yield At(Point.COMMIT, seq)\n\n    record = ",
            "    for late_key, late_data in held_back:\n"
            "        store.put(late_key, late_data)\n"
            "    yield At(Point.COMMIT, seq)\n\n    record = ",
        ),
    ),
)

_WORKER = Mutant(
    "worker-lives-on",
    "a worker that lost its database session goes on trying",
    "worker.__main__",
    (("                if conn.broken:\n                    raise\n", ""),),
)

_POLLER = Mutant(
    "poller-ends-well",
    "a poller that lost its database session ends as if it had been asked to",
    "worker.poller",
    (
        (
            "        poll_once(conn, get)\n        stop.wait(PERIOD_SECONDS)\n",
            "        try:\n"
            "            poll_once(conn, get)\n"
            "        except Exception:\n"
            "            if conn.broken:\n"
            "                return\n"
            "            raise\n"
            "        stop.wait(PERIOD_SECONDS)\n",
        ),
    ),
)

_LOCK = Mutant(
    "no-lock",
    "a second publisher goes on although another holds the lock",
    "worker.publisher",
    (("        return EXIT_LOCKED\n", ""),),
)

_TWICE = Mutant(
    "hour-twice",
    "a new publisher's first page shows its last hour twice",
    "worker.dataplane",
    (
        (
            "        unit_entries = tuple(\n",
            "        if self._last_cut is None:\n"
            "            hours += hours[-1:]\n"
            "        unit_entries = tuple(\n",
        ),
    ),
)

_WITNESS = Mutant(
    "no-witness",
    "a town that is named late is put on the map with nothing to speak for it",
    "gdelt.location",
    (("        town.offset <= EARLY\n", "        town.offset >= 0\n"),),
)

MUTANTS = {
    mutant.name: mutant
    for mutant in (_FENCE, _ROLLUP, _POINTER, _WORKER, _POLLER, _LOCK, _TWICE, _WITNESS)
}


def edited(mutant: Mutant, source: str) -> str:
    """`source` with the mutant's edits. Raises ValueError if one does not fit exactly once."""
    for old, new in mutant.edits:
        if source.count(old) != 1:
            raise ValueError(
                f"mutant {mutant.name}: its text occurs {source.count(old)} times in "
                f"{mutant.module}, not once; bring the mutant up to date with the code"
            )
        source = source.replace(old, new)
    return source


class _Loader(SourceFileLoader):
    def __init__(self, mutant: Mutant, path: str) -> None:
        super().__init__(mutant.module, path)
        self._mutant = mutant

    def get_code(self, fullname: str) -> CodeType:
        # Compiled here every time, so the cached byte-code of the real module is never used and
        # never written.
        source = Path(self.path).read_text(encoding="utf-8")
        return compile(edited(self._mutant, source), self.path, "exec", dont_inherit=True)


class _Finder(MetaPathFinder):
    def __init__(self, mutant: Mutant) -> None:
        self._mutant = mutant
        self._busy = False

    def find_spec(
        self, fullname: str, path: Sequence[str] | None, target: ModuleType | None = None
    ) -> ModuleSpec | None:
        if fullname != self._mutant.module or self._busy:
            return None
        self._busy = True
        try:
            spec = find_spec(fullname)
        finally:
            self._busy = False
        assert spec is not None and spec.origin is not None
        spec.loader = _Loader(self._mutant, spec.origin)
        return spec


def install(name: str) -> None:
    """Break this process. Call it before the module is imported."""
    if MUTANTS[name].module in sys.modules:
        raise RuntimeError(f"{MUTANTS[name].module} is imported already: nothing would be broken")
    sys.meta_path.insert(0, _Finder(MUTANTS[name]))
