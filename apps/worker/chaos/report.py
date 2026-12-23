"""From the runs to one answer that a person can read."""

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from apps.worker.chaos import places
from apps.worker.chaos.control import Result
from apps.worker.chaos.mutants import MUTANTS
from apps.worker.chaos.places import Place
from apps.worker.chaos.world import Kind, World

__all__ = ["Judged", "figures", "judge", "line", "markdown"]


ROLES = tuple(places.EFFECTS)


@dataclass
class Caught:
    """How a broken version was found out."""

    runs: int = 0
    by_rule: list[int] = field(default_factory=list[int])  # the seeds in which a rule was broken
    by_result: list[int] = field(default_factory=list[int])  # and in which the end was wrong
    first: str = ""

    @property
    def caught(self) -> bool:
        return bool(self.by_rule or self.by_result)


@dataclass
class Judged:
    world: World
    results: dict[str, Result]
    troubles: list[str]
    mutants: dict[str, Caught]
    seconds: float

    @property
    def good(self) -> bool:
        return not self.troubles

    def sound(self) -> list[Result]:
        """The runs of the real pipeline under faults."""
        return [r for r in self.results.values() if r.options.seed and r.options.mutant == "none"]

    def total(self, name: str) -> Counter[Any]:
        found: Counter[Any] = Counter()
        for result in self.sound():
            found += getattr(result, name)
        return found


def _end(result: Result) -> tuple[object, ...] | None:
    if result.final is None:
        return None
    site = result.final.site
    packed = site.content if result.options.outage else site.digest
    return packed, site.lost, site.doubled, result.final.tables.digest


FAULTS = {"killed": "killed", "frozen": "frozen", "cut": "cut off from the database"}


def spared(results: Iterable[Result]) -> list[Place]:
    """The places where nothing killed the real pipeline, but for those that a night may miss."""
    real = (r for r in results if r.options.seed and r.options.mutant == "none")
    killed = {place for result in real for place in result.killed}
    return sorted(places.PLACES - killed - set(places.NOT_KILLED))


def _idle(judged: Judged, *, night: bool) -> list[str]:
    """What the harness itself did not do. Runs in which nothing was broken prove nothing."""
    if not judged.sound():
        broken = any(entry.runs for entry in judged.mutants.values())
        return ["no run was disturbed"] if night or not broken else []
    found: list[str] = []
    for name, word in FAULTS.items():
        roles = {place.role for place in judged.total(name)}
        found += [f"no {role} process was {word}" for role in ROLES if role not in roles]
    if not judged.total("counts")["pages held against the feed"]:
        found.append("no page was held against the feed")
    if night:
        found += [f"nothing was killed at `{place}`" for place in spared(judged.results.values())]
    return found


def judge(
    world: World,
    results: dict[str, Result],
    broken: dict[str, str],
    *,
    seconds: float,
    night: bool = False,
) -> Judged:
    """`night`: these are all the runs of a night, so every place must have had its kill."""
    troubles = [f"{title}: the harness itself failed: {why}" for title, why in broken.items()]
    caught = {name: Caught() for name in MUTANTS}
    clean = results.get("clean")
    if clean is None or clean.final is None:
        return Judged(world, results, [*troubles, "there is no undisturbed run"], caught, seconds)
    same = {False: _end(clean)}
    site, tables = clean.final.site, clean.final.tables
    same[True] = (site.content, site.lost, site.doubled, tables.digest)

    for title, result in results.items():
        options = result.options
        differs = _end(result) != same[options.outage]
        found = [*result.violations, *([] if result.final is None else result.final.problems)]
        if options.mutant != "none":
            entry = caught[options.mutant]
            entry.runs += 1
            if result.violations:
                entry.by_rule.append(options.seed)
                entry.first = entry.first or result.violations[0]
            if differs or (result.final is not None and result.final.problems):
                entry.by_result.append(options.seed)
                entry.first = entry.first or (found or ["the end differs"])[0]
            continue
        troubles += [f"{title}: {what}" for what in found[:10]]
        if len(found) > 10:
            troubles.append(f"{title}: and {len(found) - 10} more")
        if result.final is not None:
            lost, doubled = result.final.site.lost, result.final.site.doubled
            if lost or doubled:
                troubles.append(f"{title}: {lost} articles lost, {doubled} doubled")
        if differs:
            troubles.append(f"{title}: the end is not that of the undisturbed run")
        again = results.get(f"{title}, again")
        if again is not None and again.trace != result.trace:
            troubles.append(f"{title}: the same seed did not give the same run")
    for name, entry in caught.items():
        if entry.runs and not entry.caught:
            troubles.append(f"the broken version {name} was not caught in {entry.runs} runs")
    judged = Judged(world, results, troubles, caught, seconds)
    troubles += _idle(judged, night=night)
    return judged


def line(title: str, result: Result | None, broken: str | None) -> str:
    if result is None:
        return f"{title:24} FAILED {broken}"
    faults = (
        f"{result.faults['SIGKILL']} killed, {result.faults['SIGSTOP']} frozen, "
        f"{result.faults['session cut']} cut"
    )
    ended = "no end" if result.final is None else (
        f"{result.final.site.lost} lost, {result.final.site.doubled} doubled, "
        f"site {result.final.site.digest[:12]}, tables {result.final.tables.digest[:12]}"
    )  # fmt: skip
    wrong = len(result.violations) + (0 if result.final is None else len(result.final.problems))
    return (
        f"{title:24} {result.seconds:6.1f} s  {result.steps:6} steps  {faults:32} "
        f"{ended}  {wrong} wrong"
    )


def coverage(judged: Judged) -> dict[str, Any]:
    killed, frozen, seen = (set(judged.total(name)) for name in ("killed", "frozen", "seen"))
    every = places.PLACES
    runs = Counter(place for result in judged.sound() for place in result.killed)
    core = every - places.OVERTAKEN
    return {
        "places": len(every),
        "killed": len(killed & every),
        "killed_or_frozen": len((killed | frozen) & every),
        "reached": len(seen & every),
        "without_overtaken": {"places": len(core), "killed": len(killed & core)},
        # How near a night is to missing a place: the places that were killed at in fewest runs.
        "seldom": {str(p): runs[p] for p in sorted(every, key=lambda p: (runs[p], p)) if runs[p]},
        "not_killed": sorted(str(place) for place in every - killed),
        "never_reached": sorted(str(place) for place in every - seen),
    }


def figures(judged: Judged) -> dict[str, Any]:
    sound = [r for r in judged.sound() if r.final is not None]
    return {
        "good": judged.good,
        "world": {
            "seed": judged.world.seed,
            "hours": judged.world.hours,
            "rows": judged.world.rows,
        },
        "files": len(judged.world.files),
        "articles": sum(len(file.articles) for file in judged.world.files.values()),
        "runs": len(judged.sound()),
        "seeds": sorted({r.options.seed for r in judged.sound() if not r.options.outage}),
        "outage_seeds": sorted({r.options.seed for r in judged.sound() if r.options.outage}),
        "faults": dict(judged.total("faults")),
        "counts": dict(judged.total("counts")),
        "lost": sum(r.final.site.lost for r in sound if r.final),
        "doubled": sum(r.final.site.doubled for r in sound if r.final),
        "coverage": coverage(judged),
        "mutants": {
            name: {"runs": c.runs, "by_rule": c.by_rule, "by_result": c.by_result}
            for name, c in judged.mutants.items()
        },
        "troubles": judged.troubles,
        "seconds": round(judged.seconds, 1),
    }


def markdown(judged: Judged) -> str:
    data = figures(judged)
    cover = data["coverage"]
    faults, counts = data["faults"], data["counts"]
    kinds = Counter(file.kind for file in judged.world.files.values())
    out = [
        f"## Chaos harness: {'nothing lost, nothing doubled' if judged.good else 'FAILED'}",
        "",
        f"{data['files']} invented files ({judged.world.hours} hours, both streams, "
        f"{data['articles']:,} articles that must reach the site), world {judged.world.seed}. "
        f"{data['runs']} disturbed runs in {judged.seconds / 60:.0f} minutes.",
        "",
    ]
    if judged.troubles:
        out += ["### What is wrong", "", *(f"- {what}" for what in judged.troubles[:40]), ""]
    out += [
        "| | |",
        "|---|---|",
        f"| Articles lost | {data['lost']} |",
        f"| Articles doubled | {data['doubled']} |",
        f"| Processes killed (`SIGKILL`) | {faults.get('SIGKILL', 0)} |",
        f"| Processes frozen (`SIGSTOP`, `SIGCONT`) | {faults.get('SIGSTOP', 0)} |",
        f"| Sessions cut by the database | {faults.get('session cut', 0)} |",
        f"| Leases taken over by another worker | {counts.get('leases taken over', 0)} |",
        f"| Late commits that the fence refused | {counts.get('late commits refused', 0)} |",
        f"| Files inserted again | {counts.get('files inserted again, and ignored', 0)} |",
        f"| `now.json` followed to its last file | {counts.get('now.json checked', 0)} times |",
        f"| Pages held against the feed | {counts.get('pages held against the feed', 0)} |",
        f"| **Places to die: killed there** | **{cover['killed']} of {cover['places']}** |",
        f"| Places reached at all | {cover['reached']} of {cover['places']} |",
        "",
        f"Seeds: {', '.join(map(str, data['seeds'])) or 'none'}; with long outages: "
        f"{', '.join(map(str, data['outage_seeds'])) or 'none'}. Run one again with "
        f"`mise run chaos -- --hours {judged.world.hours} --rows {judged.world.rows} "
        f"--world {judged.world.seed} --seeds N`, or `--outages N` for one with long outages.",
        "",
    ]
    if any(entry.runs for entry in judged.mutants.values()):
        out += ["### Broken versions, which must be caught", "",
                "| Version | A rule was broken | The end was wrong | First sign |",
                "|---|---|---|---|"]  # fmt: skip
        for name, entry in judged.mutants.items():
            first = entry.first.replace("|", "/")
            out.append(
                f"| `{name}`: {MUTANTS[name].what} | {len(entry.by_rule)} of {entry.runs} runs "
                f"| {len(entry.by_result)} of {entry.runs} | {first or 'NOT CAUGHT'} |"
            )
        out.append("")
    out += ["<details><summary>The runs</summary>", "", "```"]
    out += [line(title, result, None) for title, result in judged.results.items()]
    out += ["```", "", "</details>", "", "<details><summary>The files that were not ordinary"
            "</summary>", ""]  # fmt: skip
    out += [f"- {kinds[kind]} × {kind.value}" for kind in Kind if kind is not Kind.GOOD]
    out += ["", "</details>", "", "<details><summary>Places where nothing was killed</summary>", ""]
    reached = set(cover["never_reached"])
    reasons = {str(place): why for place, why in places.NOT_KILLED.items()}
    for place in cover["not_killed"]:
        notes = [reasons[place]] if place in reasons else []
        notes.append("never reached" if place in reached else "reached, not killed there")
        out.append(f"- `{place}`: {'; '.join(notes)}")
    seldom = list(cover["seldom"].items())[:12]
    out += ["", "Killed in the fewest runs: "
            + (", ".join(f"`{place}` ({n})" for place, n in seldom) or "none") + ".",
            "", "</details>"]  # fmt: skip
    return "\n".join(out)
