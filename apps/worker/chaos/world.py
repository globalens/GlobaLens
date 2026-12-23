"""The synthetic feed: what GDELT "publishes" during a run, and what must come of it.

A `World` is made from a seed. It holds one file for each 15-minute stamp of both streams, most of
them ordinary and some of them bad in one of the ways below, and it answers the four kinds of
address the worker asks for: `lastupdate`, the master lists, and the zips. What it answers depends
only on the seed and on the time, so two runs over one world are told the same things.

It is also the oracle. Each `File` says how its row must end and which articles a reader must be
able to reach, worked out here and not by the code under test.

Every headline is invented and every outlet is under `.example`. The place names are real cities,
so that the articles fall into many map cells.
"""

import hashlib
import io
import random
import re
import threading
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from functools import cached_property
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from gdelt import Stream
from worker import stamps

__all__ = ["START", "Article", "File", "Kind", "Server", "World"]

START = datetime(2031, 3, 4, tzinfo=UTC)
"""The first stamp. A year no real capture has, so that nobody takes this for one."""

QUARTER = timedelta(minutes=15)
MINUTE = timedelta(minutes=1)

_FOLDER = "http://data.gdeltproject.org/gdeltv2/"


class Kind(StrEnum):
    """What is wrong with a file, if anything."""

    GOOD = "good"
    FEW_BROKEN = "a few broken rows"  # under the 10% limit: the rest is loaded
    EMPTY = "no articles"
    LATE = "late by half an hour"  # listed on time, 404 until then
    VERY_LATE = "late by hours"  # arrives after its hour was compacted
    LISTED_LATE = "listed late"  # `lastupdate` passed it by; the master list has it later
    SHAKY = "cut short at first"  # the first downloads do not match the listing
    LAKE_LOST = "lake file lost"  # the store loses it between loading and publishing
    ALL_LOST = "lake file and zip lost"  # and GDELT does not serve it for some minutes
    ZIP_LOST = "zip lost after its check"  # before the lake files are made
    ZIP_GONE = "zip lost, and gone from GDELT"  # the same, and GDELT answers 404 for a while
    MISSING = "never arrives"  # listed, and 404 for ever
    UNLISTED = "never listed"
    STAYS_BAD = "stays bad"  # never matches its listing
    NOT_A_ZIP = "not a zip"
    TWO_IN_ONE = "two files in the zip"
    TOO_BROKEN = "too many broken rows"


GAPS = {Kind.MISSING, Kind.UNLISTED, Kind.STAYS_BAD}
DEAD = {Kind.NOT_A_ZIP, Kind.TWO_IN_ONE, Kind.TOO_BROKEN}

# How many of each a day holds. A shorter run has at least one of each.
_PER_DAY = {
    Kind.FEW_BROKEN: 10,
    Kind.EMPTY: 1,
    Kind.LATE: 4,
    Kind.VERY_LATE: 3,
    Kind.LISTED_LATE: 3,
    Kind.SHAKY: 5,
    Kind.LAKE_LOST: 4,
    Kind.ALL_LOST: 3,
    Kind.ZIP_LOST: 3,
    Kind.ZIP_GONE: 2,
    Kind.MISSING: 2,
    Kind.UNLISTED: 1,
    Kind.STAYS_BAD: 2,
    Kind.NOT_A_ZIP: 1,
    Kind.TWO_IN_ONE: 1,
    Kind.TOO_BROKEN: 2,
}

_CITIES = (
    ("Lyon, Rhone-Alpes, France", "FR", "FRB9", 45.75, 4.85, "fra"),
    ("Nairobi, Nairobi Area, Kenya", "KE", "KE05", -1.2833, 36.8167, "swa"),
    ("Lima, Lima, Peru", "PE", "PE15", -12.05, -77.05, "spa"),
    ("Osaka, Osaka, Japan", "JA", "JA32", 34.6667, 135.5, "jpn"),
    ("Perth, Western Australia, Australia", "AS", "AS08", -31.9333, 115.833, "zho"),
    ("Cairo, Al Qahirah, Egypt", "EG", "EG11", 30.05, 31.25, "ara"),
    ("Oslo, Oslo, Norway", "NO", "NO12", 59.9167, 10.75, "nor"),
    ("Pune, Maharashtra, India", "IN", "IN16", 18.5333, 73.8667, "hin"),
    ("Accra, Greater Accra, Ghana", "GH", "GH01", 5.55, -0.2167, "por"),
    ("Hanoi, Ha N?I, Vietnam", "VM", "VM44", 21.0333, 105.85, "vie"),
    ("Almaty, Almaty Qalasy, Kazakhstan", "KZ", "KZ02", 43.25, 76.95, "rus"),
    ("Recife, Pernambuco, Brazil", "BR", "BR30", -8.05, -34.9, "por"),
)
_WHO = ("Harbour council", "Orchard growers", "Night-bus drivers", "Lighthouse keepers",
        "School choir", "Bridge engineers", "Beekeepers", "Ferry crews")  # fmt: skip
_DOES = ("agree on", "postpone", "celebrate", "question", "rebuild", "map", "reopen", "repaint")
_WHAT = ("the old tide clock", "a bench for every street", "the longest picnic table",
         "a library on rails", "the paper lantern parade", "a garden above the depot",
         "the clock tower's second bell", "a museum of umbrellas")  # fmt: skip


@dataclass(frozen=True, slots=True)
class Article:
    """One article that a reader must be able to reach."""

    record: int
    title: str | None
    geo_type: int  # 4 a city, 1 a country, 0 nowhere
    country: str  # the country it counts for; empty unless geo_type is 1


@dataclass
class File:
    """One 15-minute file of one stream."""

    stream: Stream
    stamp: datetime
    kind: Kind
    listed: datetime | None  # when `lastupdate` names it; None: never
    mastered: datetime | None  # when the master list has it; None: never
    arrives: datetime | None  # when the address answers with the right bytes; None: never
    rows: int
    seed: str
    lost_at: datetime | None = field(default=None, compare=False)  # set during a run

    @property
    def key(self) -> tuple[Stream, datetime]:
        return self.stream, self.stamp

    @property
    def ends(self) -> str:
        """The state its row must end in."""
        return "gap" if self.kind in GAPS else "dead" if self.kind in DEAD else "published"

    @cached_property
    def _made(self) -> tuple[bytes, tuple[Article, ...]]:
        rng = random.Random(self.seed)
        lines: list[bytes] = []
        articles: list[Article] = []
        for record in range(0 if self.kind is Kind.EMPTY else self.rows):
            line, article = _line(rng, self.stream, self.stamp, record)
            lines.append(line)
            articles.append(article)
        broken = {Kind.FEW_BROKEN: max(1, self.rows // 20), Kind.TOO_BROKEN: self.rows}
        for number in range(broken.get(self.kind, 0)):
            # What a line break inside a record leaves behind: a line with one column.
            piece = f"piece {number} of a record that a line break cut".encode()
            lines.insert(rng.randrange(len(lines) + 1), piece)
        text = b"".join(line + b"\n" for line in lines)
        if self.kind is Kind.NOT_A_ZIP:
            return b"this is not a zip\n" + text[:200], ()
        members = 2 if self.kind is Kind.TWO_IN_ONE else 1
        name = stamps.file_name(self.stream, self.stamp).removesuffix(".zip")
        return _zipped(name, text, members), tuple(articles)

    @property
    def data(self) -> bytes:
        """The zip that the listing describes."""
        return self._made[0]

    @property
    def articles(self) -> tuple[Article, ...]:
        """What a reader must find, once each."""
        return self._made[1] if self.ends == "published" else ()

    @cached_property
    def md5(self) -> str:
        return hashlib.md5(self.data, usedforsecurity=False).hexdigest()

    def answer(self, now: datetime) -> bytes | None:
        """What its address answers at `now`; None is a 404."""
        gone = self.lost_at is not None and self.kind in (Kind.ALL_LOST, Kind.ZIP_GONE)
        # Longer than a lease, so that a worker that takes over finds nothing there.
        if gone and self.lost_at is not None and now < self.lost_at + 7 * MINUTE:
            return None
        if self.kind is Kind.STAYS_BAD:
            return self.data[:-7] if self.listed is not None and now >= self.listed else None
        if self.arrives is not None and now >= self.arrives:
            return self.data
        if self.kind is Kind.SHAKY and self.listed is not None and now >= self.listed:
            return self.data[:-7]
        return None


def _line(
    rng: random.Random, stream: Stream, stamp: datetime, record: int
) -> tuple[bytes, Article]:
    """One GKG 2.1 line: 27 columns, the ones nobody reads left empty."""
    text = f"{stamp:%Y%m%d%H%M%S}"
    translated = stream is Stream.TRANSLATED
    name, country, adm1, lat, lon, srclc = rng.choice(_CITIES)
    draw = rng.random()
    geo_type = 4 if draw < 0.8 else 1 if draw < 0.92 else 0
    place = ""
    if geo_type == 4:
        # A town in the first 250 characters is the article's place. One that is named later needs
        # another witness (ADR-0048), and one in nine here is and has none: it is nowhere.
        draw = rng.randrange(900)
        offset = draw % 251 if draw < 800 else draw - 549  # from 251 on
        place = f"4#{name}#{country}#{adm1}##{lat}#{lon}#-{1000 + len(name)}#{offset}"
        if offset > 250:
            geo_type = 0
    elif geo_type == 1:
        place = f"1#{name.rsplit(', ', 1)[-1]}#{country}#{country}##{lat}#{lon}#{country}#20"
    title = None
    if rng.random() < 0.95:
        title = f"{rng.choice(_WHO)} {rng.choice(_DOES)} {rng.choice(_WHAT)}, part {record + 1}"
    outlet = f"paper-{rng.randrange(40)}.example"
    columns = [""] * 27
    columns[0] = f"{text}-{'T' if translated else ''}{record}"
    columns[1] = text
    columns[2] = "1"
    columns[3] = outlet
    columns[4] = f"https://{outlet}/{stream.value}/{text}/{record}"
    columns[8] = "TAX_FNCACT_MAYOR,12;WB_137_WATER,40;"
    columns[10] = place
    columns[15] = f"{rng.randrange(-60, 60) / 10},1.5,4,5.5,20,0.5,{rng.randrange(90, 900)}"
    columns[25] = f"srclc:{srclc};eng:GT-{srclc.upper()} 1.0" if translated else ""
    columns[26] = "" if title is None else f"<PAGE_TITLE>{title}</PAGE_TITLE>"
    return "\t".join(columns).encode(), Article(
        record, title, geo_type, country if geo_type == 1 else ""
    )


def _zipped(name: str, text: bytes, members: int) -> bytes:
    sink = io.BytesIO()
    with zipfile.ZipFile(sink, "w", zipfile.ZIP_DEFLATED) as archive:
        for number in range(members):
            info = zipfile.ZipInfo(
                name if number == 0 else f"{number}-{name}", (2031, 3, 4, 0, 0, 0)
            )
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, text)
    return sink.getvalue()


class World:
    """Every file of a run. `hours` is the length of the feed, 24 for a day."""

    def __init__(self, seed: int, hours: int, rows: int) -> None:
        if not 6 <= hours <= 24:
            raise ValueError("a run holds 6 to 24 hours: fewer do not hold one of each fault")
        self.seed, self.hours, self.rows = seed, hours, rows
        rng = random.Random(f"world {seed} {hours} {rows}")
        kinds = self._place(rng)
        self.files: dict[tuple[Stream, datetime], File] = {}
        for slot in range(4 * hours):
            stamp = START + slot * QUARTER
            for stream in Stream:
                kind = kinds.get((stream, stamp), Kind.GOOD)
                file = self._file(rng, stream, stamp, kind)
                self.files[file.key] = file
        self.end = START + timedelta(hours=hours)
        self.settled = self.end + 50 * MINUTE
        """When everything but the gaps must be on the site: past the last hour's compaction."""

    def _place(self, rng: random.Random) -> dict[tuple[Stream, datetime], Kind]:
        """Which file has which fault. At most one of a stamp's two files has one, and the first
        stamp, which starts the ledger, has none."""
        free = {START + n * QUARTER for n in range(1, 4 * self.hours - 1)}
        placed: dict[tuple[Stream, datetime], Kind] = {}
        # The kinds that fit in fewest places first.
        order = [Kind.LATE, Kind.LISTED_LATE, Kind.ALL_LOST, Kind.ZIP_GONE, Kind.VERY_LATE]
        for kind in [*order, *(k for k in _PER_DAY if k not in order)]:
            for _ in range(max(1, _PER_DAY[kind] * self.hours // 24)):
                fits = sorted(stamp for stamp in free if self._fits(kind, stamp))
                stamp = rng.choice(fits)
                free.discard(stamp)
                placed[rng.choice(list(Stream)), stamp] = kind
        return placed

    def _fits(self, kind: Kind, stamp: datetime) -> bool:
        if kind is Kind.LATE:  # it must arrive well before its hour is compacted
            return stamp.minute == 0
        if kind is Kind.LISTED_LATE:  # GDELT's next listing completes it, or the one after
            return stamp.minute == 0
        if kind in (Kind.ALL_LOST, Kind.ZIP_GONE):  # the repair needs some minutes
            return stamp.minute in (0, 15)
        if kind is Kind.VERY_LATE:  # and this one well after
            return stamp + timedelta(hours=3, minutes=30) < START + timedelta(hours=self.hours)
        return True

    def _file(self, rng: random.Random, stream: Stream, stamp: datetime, kind: Kind) -> File:
        lag = 1 if stream is Stream.ENGLISH else 4
        listed = stamp + lag * MINUTE + timedelta(seconds=rng.randrange(50))
        arrives: datetime | None = listed
        mastered: datetime | None = listed
        if kind is Kind.LATE:
            arrives = stamp + 35 * MINUTE
        elif kind is Kind.VERY_LATE:
            arrives = stamp + timedelta(hours=3)
        elif kind is Kind.SHAKY:
            arrives = listed + timedelta(seconds=100)
        elif kind in (Kind.MISSING, Kind.UNLISTED, Kind.STAYS_BAD):
            arrives = None
        first = listed
        if kind is Kind.LISTED_LATE:
            mastered = stamp + 32 * MINUTE
        elif kind is Kind.UNLISTED:
            mastered = None
        shown = None if kind in (Kind.LISTED_LATE, Kind.UNLISTED) else first
        rows = self.rows + rng.randrange(-self.rows // 4, self.rows // 4 + 1)
        seed = f"file {self.seed} {stream.value} {stamp:%Y%m%d%H%M}"
        return File(stream, stamp, kind, shown, mastered, arrives, rows, seed)

    def renew(self) -> None:
        """Forget what happened in a run, so that the next one starts from the same world."""
        for file in self.files.values():
            file.lost_at = None

    def changes(self) -> list[datetime]:
        """Every time at which a listing changes, oldest first."""
        times = {t for f in self.files.values() for t in (f.listed, f.mastered) if t is not None}
        return sorted(times)

    # --- What GDELT answers -------------------------------------------------------------------

    def _lines(self, file: File) -> str:
        """The three lines of one batch. Only the last is about a file that exists here."""
        base = f"{_FOLDER}{file.stamp:%Y%m%d%H%M%S}"
        other = ".translation" if file.stream is Stream.TRANSLATED else ""
        none = "0" * 32
        return (
            f"10 {none} {base}{other}.export.CSV.zip\n"
            f"10 {none} {base}{other}.mentions.CSV.zip\n"
            f"{len(file.data)} {file.md5} {_FOLDER}{stamps.file_name(file.stream, file.stamp)}\n"
        )

    def lastupdate(self, stream: Stream, now: datetime) -> str | None:
        shown = [
            f for f in self.files.values()
            if f.stream is stream and f.listed is not None and f.listed <= now
        ]  # fmt: skip
        return self._lines(max(shown, key=lambda f: f.stamp)) if shown else None

    def masterlist(self, stream: Stream, now: datetime) -> str:
        held = [
            f for f in self.files.values()
            if f.stream is stream and f.mastered is not None and f.mastered <= now
        ]  # fmt: skip
        return "".join(self._lines(f) for f in sorted(held, key=lambda f: f.stamp))

    def answer(self, name: str, now: datetime) -> bytes | None:
        """The body of `gdeltv2/<name>` at `now`, or None for a 404."""
        for stream, suffix in ((Stream.ENGLISH, ""), (Stream.TRANSLATED, "-translation")):
            if name == f"lastupdate{suffix}.txt":
                text = self.lastupdate(stream, now)
                return None if text is None else text.encode()
            if name == f"masterfilelist{suffix}.txt":
                return self.masterlist(stream, now).encode()
        match = re.fullmatch(r"(\d{14})(\.translation)?\.gkg\.csv\.zip", name)
        if match is None:
            return None
        stream = Stream.TRANSLATED if match.group(2) else Stream.ENGLISH
        file = self.files.get((stream, stamps.parse_stamp(match.group(1))))
        return None if file is None else file.answer(now)


class Server:
    """The world over HTTP on this machine, at the harness's time."""

    def __init__(self, world: World, clock: Callable[[], datetime]) -> None:
        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.0"

            def do_GET(self) -> None:
                name = urlsplit(self.path).path.removeprefix("/gdeltv2/")
                body = world.answer(name, clock())
                if body is None:
                    self.send_error(404)
                    return
                tail = re.fullmatch(r"bytes=-(\d+)", self.headers.get("Range", ""))
                if tail is not None:
                    body = body[-int(tail.group(1)) :]
                self.send_response(200 if tail is None else 206)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format: str, *args: object) -> None:
                """Nothing: the trace says what was asked for."""

        self._http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._http.daemon_threads = True
        self.port: int = self._http.server_address[1]
        self._thread = threading.Thread(target=self._http.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._http.shutdown()
        self._http.server_close()
