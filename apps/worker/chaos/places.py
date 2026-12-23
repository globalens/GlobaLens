"""Every place where a process of the pipeline can die between two lasting effects.

A lasting effect is a thing that a crash does not undo: a commit in PostgreSQL that changed a row,
an object renamed into place in the store, a new `now.json`. What a crash leaves behind depends
only on which effect was the last one and which one never happened, so a place is that pair:
`last effect -> next effect`. An explicit transaction of more than one write has places inside it
as well, because what dies there must be undone as a whole.

This list is the denominator of the coverage figure, and it is written by hand from the source.
Two things keep it honest. `tests/unit/test_chaos_places.py` reads the source and fails when a
function writes somewhere that is not in `EFFECTS`. And a run that arrives at a pair that is not
listed here fails, whatever else it found.

`start` is a process that has done nothing yet. `fenced` is one whose last commit was refused: what
it had done before belongs to nobody any more.
"""

import re
from dataclasses import dataclass

__all__ = [
    "EFFECTS",
    "NOT_KILLED",
    "OVERTAKEN",
    "PLACES",
    "RARE",
    "Place",
    "Unlisted",
    "at_commit",
    "between",
    "inside",
    "writes",
]


@dataclass(frozen=True, slots=True, order=True)
class Place:
    role: str  # poll, work or publish
    name: str

    def __str__(self) -> str:
        return f"{self.role}: {self.name}"


# The functions that make lasting effects, and what the harness calls each effect. The unit test
# compares the keys with the source.
EFFECTS = {
    "poll": {"fence.enlist": ("fence.enlist",)},
    "work": {
        "aside.lease": ("aside.lease",),
        "aside.put_off": ("aside.put_off",),
        "aside.restore": ("aside.restore",),
        "aside.mend": ("put display file again", "put facts file again"),
        "fence.lease": ("fence.lease",),
        "fence.release": ("fence.release",),
        "fence.to_aside": ("fence.to_aside",),
        "fence.to_dead": ("fence.to_dead",),
        "fence.to_fetched": ("fence.to_fetched",),
        "fence.to_gap": ("fence.to_gap",),
        "fence.to_loaded": ("fence.to_loaded",),
        "fence.to_verified": ("fence.to_verified",),
        "tier1._keep": ("put zip",),
        "tier1.walk": ("put display file", "put facts file"),
    },
    "publish": {
        "publish.take_seq": ("publish.take_seq",),
        "publish.commit": ("publish.commit",),
        "publish.set_aside": ("publish.set_aside",),
        "publish._expose": ("put now.json",),
        "publish.run_pass": (
            "put shard", "put index", "put hour shard", "put hour index", "put hour manifest",
            "put manifest", "put journal",
        ),
    },
}  # fmt: skip


OBJECTS = (
    "put hour shard", "put hour index", "put shard", "put index", "put hour manifest",
    "put manifest",
)  # fmt: skip


def between(role: str, last: str, following: str) -> Place:
    return Place(role, f"{last} -> {following}")


def inside(role: str, site: str) -> Place:
    """In a transaction, after a write of it and before the next one."""
    return Place(role, f"inside {site}")


def at_commit(role: str, site: str) -> Place:
    """In a transaction, after its last write and before its COMMIT."""
    return Place(role, f"before COMMIT of {site}")


def _places() -> frozenset[Place]:
    found: set[Place] = set()

    def add(role: str, last: tuple[str, ...], following: tuple[str, ...]) -> None:
        found.update(between(role, a, b) for a in last for b in following)

    add("poll", ("start", "fence.enlist"), ("fence.enlist",))
    found.update({inside("poll", "fence.enlist"), at_commit("poll", "fence.enlist")})

    # A worker. A walk that ended leaves the next one's lease to take, a repair's first.
    ended = (
        "fence.release", "fence.to_loaded", "fence.to_gap", "fence.to_dead", "fence.to_aside",
        "aside.restore", "aside.put_off",
    )  # fmt: skip
    add("work", ("start", "fenced", *ended), ("aside.lease", "fence.lease"))
    # A lease finds the row listed, fetched or verified, as the walk before it left it.
    add(
        "work",
        ("fence.lease",),
        (
            "put zip", "fence.to_fetched", "fence.to_verified", "put display file",
            "fence.release", "fence.to_gap", "fence.to_dead", "fence.to_aside",
        ),
    )  # fmt: skip
    add("work", ("put zip",), ("fence.to_fetched", "put display file", "fence.to_dead"))
    add("work", ("fence.to_fetched",), ("fence.to_verified", "fence.release"))
    add("work", ("fence.to_verified",), ("put display file", "fence.to_dead", "fence.to_aside"))
    add("work", ("put display file",), ("put facts file",))
    add("work", ("put facts file",), ("fence.to_loaded",))
    add("work", ("aside.lease",), ("put display file again", "aside.put_off"))
    add("work", ("put display file again",), ("put facts file again",))
    add("work", ("put facts file again",), ("aside.restore", "aside.put_off"))
    found.update({inside("work", "fence.to_gap"), at_commit("work", "fence.to_gap")})

    # A pass. It leaves out what the store has already, so it can begin anywhere in this order.
    add("publish", ("start", "publish.commit", "publish.set_aside"), ("publish.take_seq",))
    add("publish", ("publish.take_seq",), (*OBJECTS, "publish.set_aside"))
    add("publish", ("put hour shard",), ("put hour shard", "put hour index"))
    add("publish", ("put hour index",), ("put shard", "put hour manifest", "publish.set_aside"))
    add("publish", ("put shard",), ("put shard", "put index"))
    add("publish", ("put index",), ("put shard", "put hour manifest", "publish.set_aside"))
    add("publish", ("put hour manifest",), ("put manifest",))
    add("publish", ("put manifest",), ("put journal",))
    add("publish", ("put journal",), ("put now.json",))
    add("publish", ("put now.json",), ("publish.commit",))
    for site in ("publish.take_seq", "publish.commit", "publish.set_aside"):
        found.add(at_commit("publish", site))
    found.add(inside("publish", "publish.commit"))
    return frozenset(found)


def _overtaken() -> frozenset[Place]:
    """Where only a publisher can stand that was held while its successor went on: it wakes and
    stores one object more, and finds that the next ones are there by now."""
    pairs = {(a, b) for i, a in enumerate(OBJECTS[:4]) for b in OBJECTS[i + 1 :]}
    pairs |= {("put hour index", "put hour shard"), ("put hour index", "put hour index"),
              ("put index", "put index"), ("put shard", "publish.set_aside"),
              ("put hour shard", "publish.set_aside")}  # fmt: skip
    return frozenset(between("publish", a, b) for a, b in pairs) - _places()


OVERTAKEN = _overtaken()
PLACES = _places() | OVERTAKEN

_BESIDE = (
    "comes only while a publisher that was held and its successor store the same objects side by "
    "side, and one of them skips what the other has just stored"
)
_LOST = (
    "comes only when a worker died with the zip in its hands and the store and GDELT have both "
    "lost it, and the same worker then goes straight on to a repair"
)

# A night may miss these. Not every one is out of reach: some nights do kill there.
NOT_KILLED = {
    between("work", "fence.to_verified", "fence.to_aside"):
        "needs eight damaged copies of one lake file",
    between("work", "put facts file again", "aside.put_off"):
        "needs a store that loses an object right after it took it",
    between("work", "put zip", "fence.to_dead"):
        "needs an unusable zip that the store also loses, and no file here has both faults",
    between("work", "fence.to_aside", "aside.lease"): _LOST,
    between("work", "fence.to_aside", "fence.lease"):
        "needs another worker to take the repair in the same moment",
    between("publish", "put hour index", "publish.set_aside"):
        "needs a lake file that is lost in the minutes before an hourly compaction",
    between("publish", "put hour index", "put hour index"): _BESIDE,
    between("publish", "put hour index", "put hour shard"): _BESIDE,
    between("publish", "put hour index", "put index"): _BESIDE,
    between("publish", "put hour shard", "publish.set_aside"): _BESIDE,
    between("publish", "put hour shard", "put hour manifest"): _BESIDE,
    between("publish", "put hour shard", "put index"): _BESIDE,
    between("publish", "put hour shard", "put manifest"): _BESIDE,
    between("publish", "put hour shard", "put shard"): _BESIDE,
    between("publish", "put index", "put index"): _BESIDE,
    between("publish", "put shard", "publish.set_aside"): _BESIDE,
}  # fmt: skip

# Where a run stands seldom, and mostly at a moment at which the harness would hold back. The first
# time that a run stands there, it kills. Measured over a day of files, in 12 runs.
RARE = frozenset(NOT_KILLED) | {
    between("work", "fence.lease", "fence.to_aside"),
    between("work", "fence.to_gap", "aside.lease"),
    between("work", "fence.to_gap", "fence.lease"),
    at_commit("work", "fence.to_gap"),
    between("work", "put zip", "put display file"),
    between("publish", "publish.take_seq", "put hour index"),
    between("publish", "put hour index", "put manifest"),
    between("publish", "put hour index", "put shard"),
    between("publish", "put index", "publish.set_aside"),
    between("publish", "put index", "put manifest"),
    between("publish", "put shard", "put hour manifest"),
    between("publish", "put shard", "put manifest"),
}
"""The places where a night may end without a kill, and why. They count as not hit. A night that
killed nothing at any other place fails: then the harness has stopped doing its work."""


class Unlisted(Exception):
    """A statement of which nobody can say from its text whether it writes."""


_WRITES = ("insert", "update", "delete", "merge")
_A_WRITE = re.compile(r"\b(?:insert|(?<!for )(?<!key )update|delete|merge)\b")
# `insert into ingest.interval (stream, ...)` names columns; it calls nothing.
_A_CALL = re.compile(r"(?<!into )\bingest\.\w+\s*\(")


def writes(statement: str) -> bool:
    """Whether an SQL statement makes a lasting effect, told by its first word. Raises Unlisted
    where that word does not tell: a process would write there and never be stopped."""
    text = " ".join(statement.lower().split())
    verb = text.split(" ", 1)[0]
    if _A_CALL.search(text):
        raise Unlisted(f"it calls a function of the ledger, which may write: {text[:80]}")
    if verb in _WRITES:
        return True
    if verb not in ("select", "set", "with"):
        raise Unlisted(f"nobody has said whether `{verb}` writes: {text[:80]}")
    if verb == "with" and _A_WRITE.search(text):
        raise Unlisted(f"it writes, and begins with `with`: {text[:80]}")
    return False
