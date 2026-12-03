"""Read and enrich the title objects reachable from a frozen data plane's current pointer."""

# PyArrow does not ship type stubs (same boundary as worker.shards).
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

import hashlib
import os
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from functools import cache
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any
from urllib.parse import urlsplit

import pyarrow as pa
from gdelt.lang import LANGS
from worker import manifest
from worker.dataplane import is_content_key

from .shard import Gloss, enrich

_OBJECT = re.compile(
    r"live/dt=\d{4}-\d\d-\d\d/(?:shards|titles|hour|manifest)/[a-f0-9]{32}\.(?:json|arrow)"
)


@dataclass(frozen=True)
class Title:
    lang: str
    text: str
    host: str
    url: str


def rows(table: Any) -> Iterator[Title | None]:
    for row in table.select(["lang", "title", "url", "outlet"]).to_pylist():
        url = row["url"]
        lang = row["lang"]
        try:
            origin = urlsplit(url) if isinstance(url, str) else None
            host = origin.hostname if origin and origin.scheme in {"http", "https"} else None
        except ValueError:
            host = None
        outlet = row["outlet"].lower()
        if (
            host
            and host.removeprefix("www.") == outlet.removeprefix("www.")
            and isinstance(lang, int)
            and 0 < lang < len(LANGS)
        ):
            yield Title(LANGS[lang].tag, row["title"], host, url)
        else:
            yield None


class Replay:
    """Follow the head pointer, never an obsolete interval or arbitrary filesystem path."""

    def __init__(self, source: Path):
        self.source = source.resolve()
        self.now = manifest.read_now((self.source / "now.json").read_bytes())
        self.head = manifest.read_pass_manifest(self.read(self.now.manifest))
        self.history = (
            manifest.read_hour_manifest(self.read(self.head.hour)) if self.head.hour else None
        )

    def read(self, key: str) -> bytes:
        if not _OBJECT.fullmatch(key):
            raise ValueError("unexpected object key")
        data = (self.source / key).read_bytes()
        if not is_content_key(key, data):
            raise ValueError("object content does not match its key")
        return data

    def indexes(self) -> Iterator[manifest.TitleIndex]:
        yield from (unit.titles for unit in self.head.open)
        if self.history:
            for hour in self.history.hours:
                yield manifest.read_title_index(self.read(hour.titles.key))[1]

    def titles(self) -> Iterator[Title]:
        seen: set[str] = set()
        for index in self.indexes():
            for ref in (*index.cells.values(), index.country):
                if ref and ref.key not in seen:
                    seen.add(ref.key)
                    yield from (
                        row
                        for row in rows(pa.ipc.open_stream(self.read(ref.key)).read_all())
                        if row
                    )

    def publish(self, destination: Path, lookup: Callable[[Title], Gloss | None]) -> int:
        """Populate a new CDN root and install its pointer last. Never mutate a source object."""
        destination = destination.resolve()
        if (
            destination == self.source
            or destination.is_relative_to(self.source)
            or self.source.is_relative_to(destination)
        ):
            raise ValueError("use a separate destination outside the original replay")
        destination.mkdir(parents=True, exist_ok=True)
        count = 0

        def put(old: str, data: bytes) -> str:
            path = Path(old)
            key = (path.parent / (hashlib.sha256(data).hexdigest()[:32] + path.suffix)).as_posix()
            target = destination / key
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=target.parent, delete=False) as temp:
                    temp.write(data)
                os.replace(temp.name, target)
            elif not is_content_key(key, target.read_bytes()):
                raise ValueError("an existing destination object is corrupt")
            return key

        def copy_points(points: manifest.Points) -> None:
            put(points.ref.key, self.read(points.ref.key))

        @cache
        def title_ref(ref: manifest.Ref) -> manifest.Ref:
            nonlocal count
            data = self.read(ref.key)
            table = pa.ipc.open_stream(data).read_all()
            if table.num_rows != ref.rows or len(data) != ref.bytes:
                raise ValueError("title reference disagrees with its shard")
            values = [lookup(title) if title else None for title in rows(table)]
            rendered = sum(g is not None for g in values)
            count += rendered
            if rendered or "gloss" in table.column_names:
                data = enrich(table, values)
            return replace(ref, key=put(ref.key, data), bytes=len(data))

        def translate_index(index: manifest.TitleIndex) -> manifest.TitleIndex:
            return manifest.TitleIndex(
                {cell: title_ref(ref) for cell, ref in index.cells.items()},
                title_ref(index.country) if index.country else None,
            )

        units: list[manifest.Unit] = []
        for unit in self.head.open:
            copy_points(unit.points)
            units.append(replace(unit, titles=translate_index(unit.titles)))
        hour_key = self.head.hour
        if self.history and hour_key:
            hours: list[manifest.Hour] = []
            for hour in self.history.hours:
                copy_points(hour.points)
                stamp, index = manifest.read_title_index(self.read(hour.titles.key))
                data = manifest.title_index_bytes(stamp, translate_index(index))
                ref = replace(hour.titles, key=put(hour.titles.key, data), bytes=len(data))
                hours.append(replace(hour, titles=ref))
            hour_key = put(hour_key, replace(self.history, hours=hours).bytes())
        head_key = put(self.now.manifest, replace(self.head, hour=hour_key, open=units).bytes())
        with NamedTemporaryFile(dir=destination, delete=False) as handle:
            handle.write(replace(self.now, manifest=head_key).bytes())
        os.replace(handle.name, destination / "now.json")
        return count
