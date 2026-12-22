"""Pack one saved day of the reader into a single file for the free preview (ADR-0037).

    uv run python -m apps.jobs.reader.edition CDN MAPS day.tar.gz --day 2026-11-10

CDN is a published edition (now.json and live/), MAPS a folder with the pinned basemap/ and geo/
files. The bundle holds only what the edition's manifests name, the worldwide search built from it,
and the two maps. The receipt printed at the end carries counts and a hash, never a headline or an
outlet: it is what `apps/web/free-preview/edition.json` records in the public repository.

Headlines come out as an outlet, a title and a link. `--drop-outlets` leaves out every outlet a file
names (an outlet that asked us to stop), and `--only-outlets` keeps only those a file names. How
many headlines each listed outlet had is printed beside the receipt, not in it. A name to leave out
that no headline carries stops the run, since it is probably misspelt. English lines are left out
unless `--english-policies` names a folder of reviewed outlet policies that are still in date today
(apps/jobs/translation/policy.py).
"""

import argparse
import gzip
import hashlib
import json
import re
import sys
import tarfile
import tempfile
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from worker.manifest import Ref, read_now
from worker.shards import read_titles
from worker.translation import Gloss

from apps.jobs.reader.search import build_search
from apps.jobs.translation.input import Title, title_of
from apps.jobs.translation.policy import Policies
from apps.jobs.translation.replay import Replay

PINS = Path("packages/basemap/pins.json")
_HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9][a-z0-9-]*[a-z0-9]")


@dataclass(frozen=True)
class Selection:
    """Which headlines and which English lines go in. By default: every headline, no English."""

    drop: frozenset[str] = frozenset()
    only: frozenset[str] | None = None
    english: Callable[[Title], bool] | None = None

    def keeps(self, outlet: str, url: str | None) -> bool:
        try:
            hosts = _hosts(outlet, url)
        except ValueError:
            return False
        if _listed(hosts, self.drop):
            return False
        return self.only is None or bool(_listed(hosts, self.only))


def _hosts(outlet: str, url: str | None) -> set[str]:
    """Whose headline this is: the outlet GDELT names, and the host its link goes to."""
    link = urlsplit(url or "").hostname or ""
    return {outlet.lower().removeprefix("www."), link.removeprefix("www.")}


def _listed(hosts: set[str], names: frozenset[str]) -> set[str]:
    """The listed names these hosts fall under: the host itself, or one it is below."""
    parts = [host.split(".") for host in hosts]
    return {".".join(part[i:]) for part in parts for i in range(len(part))} & names


def hosts_file(path: Path) -> frozenset[str]:
    """One host a line; `#` starts a comment."""
    hosts: set[str] = set()
    for number, line in enumerate(path.read_text().splitlines(), 1):
        host = line.partition("#")[0].strip().lower().removeprefix("www.")
        if not host:
            continue
        if not _HOST.fullmatch(host):
            raise ValueError(f"{path.name} line {number}: write a host such as news.example")
        hosts.add(host)
    return frozenset(hosts)


def _map_files(maps: Path, pins: Mapping[str, Mapping[str, Any]]) -> dict[str, Path]:
    found: dict[str, Path] = {}
    for kind in ("basemap", "geo"):
        pin = pins[kind]
        path = maps / pin["key"]
        with path.open("rb") as handle:
            digest = hashlib.file_digest(handle, "sha256").hexdigest()
        if digest != pin["sha256"] or path.stat().st_size != pin["bytes"]:
            raise ValueError(f"the {kind} file is not the one packages/basemap/pins.json names")
        found[pin["key"]] = path
    return found


def _pack(files: Mapping[str, Path], destination: Path) -> None:
    """A tar with names in order and no times, owners or modes, so equal content is equal bytes."""
    with (
        tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as raw,
        gzip.GzipFile(filename="", fileobj=raw, mode="wb", compresslevel=6, mtime=0) as zipped,
        tarfile.open(fileobj=zipped, mode="w", format=tarfile.USTAR_FORMAT) as archive,
    ):
        for name in sorted(files):
            info = tarfile.TarInfo(name)
            info.size = files[name].stat().st_size
            info.mode = 0o644
            with files[name].open("rb") as handle:
                archive.addfile(info, handle)
    Path(raw.name).replace(destination)


def build_bundle(
    cdn: Path,
    maps: Path,
    pins: Mapping[str, Mapping[str, Any]],
    destination: Path,
    day: date,
    selection: Selection,
) -> dict[str, Any]:
    replay = Replay(cdn)
    stamps = [clock.stamp for clock in replay.now.streams.values() if clock]
    newest = max(stamps).astimezone(UTC).date() if stamps else None
    if newest != day:
        raise ValueError(f"this edition's newest interval is on {newest}, not {day}")
    map_files = _map_files(maps, pins)

    # An English line already in the edition survives only if the selection asks for it.
    lines: dict[Title, Gloss] = {}

    def refs() -> dict[str, Ref]:
        found: dict[str, Ref] = {}
        for index in replay.indexes():
            for ref in (*index.cells.values(), *([index.country] if index.country else [])):
                found[ref.key] = ref
        return found

    listed = selection.drop | (selection.only or frozenset())
    if listed:
        rows: Counter[str] = Counter()
        for key in refs():
            for row in read_titles(replay.read(key)):
                try:
                    rows.update(_listed(_hosts(row.outlet, row.url), listed))
                except ValueError:
                    continue
        unknown = sorted(name for name in selection.drop if not rows[name])
        if unknown:
            raise ValueError(
                f"no headline of this day is from {', '.join(unknown)}: check the spelling, or take"
                " the name off the list if the outlet is not in this day"
            )
        # Beside the receipt and not in it: the receipt is public, and this says who objected.
        for name in sorted(listed):
            what = "left out" if name in selection.drop else "listed to keep"
            print(f"{name}: {rows[name]} headlines {what}", file=sys.stderr)

    if selection.english is not None:
        for key in refs():
            for row in read_titles(replay.read(key)):
                title = title_of(row.lang, row.title, row.outlet, row.url)
                if row.gloss and title and selection.english(title):
                    lines[title] = row.gloss

    with tempfile.TemporaryDirectory(prefix="globalens-edition-") as temporary:
        plane = Path(temporary) / "plane"
        replay.publish(plane, lines.get, selection.keeps)
        search = Path(temporary) / "search"
        build_search(plane, search)
        chosen = {
            path.relative_to(root).as_posix(): path
            for root, pattern in ((plane, "live/**/*"), (search, "**/*"))
            for path in root.glob(pattern)
            if path.is_file()
        }

        headlines = english = 0
        outlets: set[str] = set()
        replay = Replay(plane)
        for key in refs():
            for row in read_titles(replay.read(key)):
                headlines += 1
                english += row.gloss is not None
                outlets.add(row.outlet)
        destination.parent.mkdir(parents=True, exist_ok=True)
        _pack({**chosen, **map_files}, destination)
        written = read_now((search / "now.json").read_bytes())

    with destination.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    return {
        "day": day.isoformat(),
        "sha256": digest,
        "bytes": destination.stat().st_size,
        "seq": written.seq,
        "headlines": headlines,
        "outlets": len(outlets),
        "english_lines": english,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("cdn", type=Path, help="published edition: now.json and live/")
    parser.add_argument("maps", type=Path, help="folder with the pinned basemap/ and geo/ files")
    parser.add_argument("destination", type=Path, help="the bundle to write, a .tar.gz")
    parser.add_argument("--day", type=date.fromisoformat, required=True, help="the UTC day shown")
    parser.add_argument("--drop-outlets", type=Path, help="hosts to leave out, one a line")
    parser.add_argument("--only-outlets", type=Path, help="keep only these hosts, one a line")
    parser.add_argument(
        "--english-policies",
        type=Path,
        help="reviewed outlet policies; keeps English lines for outlets that allow them today",
    )
    args = parser.parse_args()
    english = None
    if args.english_policies:
        english = Policies(args.english_policies, datetime.now(UTC).date()).permits
    receipt = build_bundle(
        args.cdn,
        args.maps,
        json.loads(PINS.read_text()),
        args.destination,
        args.day,
        Selection(
            drop=hosts_file(args.drop_outlets) if args.drop_outlets else frozenset(),
            only=hosts_file(args.only_outlets) if args.only_outlets else None,
            english=english,
        ),
    )
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
