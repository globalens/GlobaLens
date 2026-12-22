"""The dead-man switch: is each stream still reaching the public site?

A committed pass proves only that the publisher runs. The hourly tidy-up pass commits for a day
after the last file, so a ping after every commit stayed quiet for a day too. This module asks
the ledger a different question on every turn of the publisher's loop, whether that turn
published, had nothing to do or failed: how old is the newest *published* file of each stream?

While both are younger than STALE_AFTER, it pings Healthchecks.io's check every PING_EVERY.
When one is not, it reports a failure, with a line that names the stream and says whether GDELT
has listed anything newer (then the fault is on this side) or not (then it is GDELT that is late
or stopped). A publisher that has died, or that cannot reach its database, sends neither, and
the check's own timer raises the alarm. docs/runbooks/ingest-stalled.md has the check's settings
and what to do.

It also reports a damaged file that is still set aside after ASIDE_OVERDUE, because then the
automatic repair is not working (docs/adr/0040-damaged-files-are-set-aside.md). It says so once
per file, as one failure followed by the usual successes. A check that stayed red for one missing
quarter hour would hide a stream that stops.

Age is measured from the file's stamp, not from when it was published: after an outage the
publisher works through old files, and those are not news. Nor is a valid file with no articles in
it, so only files with rows count.
"""

import logging
import time
import urllib.parse
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, LiteralString

from gdelt import Stream

from worker.ledger.fence import Connection

__all__ = [
    "ASIDE_OVERDUE",
    "PING_EVERY",
    "SETTLE",
    "STALE_AFTER",
    "Freshness",
    "Overdue",
    "Watch",
    "overdue",
    "ping",
    "read",
]

log = logging.getLogger(__name__)

STALE_AFTER = timedelta(minutes=50)
"""How old a stream's newest published stamp may be. The translated file of a stamp is normally
out within minutes of it, so a healthy stream's age swings between a few minutes and about 25.
50 lets either stream miss a file, or run 25 minutes later than usual, without an alarm. The
English file of a stamp is out some minutes *before* it, so 50 is also about the most that still
raises the alarm within an hour of the last English file."""

PING_EVERY = 300.0
"""Seconds between two reports of the same state. The check's grace is set against this."""

SETTLE = 600.0
"""Seconds after its start in which a publisher does not report a failure: it may only be
catching up. It stays silent instead, and a process that keeps restarting is silent for good,
which the check's own timer notices."""

ASIDE_OVERDUE = timedelta(hours=1)
"""How long a file may be set aside before a person is told. By then the repair has been tried
about seven times."""

PING_SECONDS = 10.0

Opener = Callable[..., Any]
Pinger = Callable[[str | None, str | None], bool]

# Read-only, and each `limit 1` walks the primary key back from the newest stamp.
_NEWEST: LiteralString = """
select s.stream,
       now(),
       (select i.stamp from ingest.interval i
         where i.stream = s.stream and i.state = 'published' and i.aside_at is null
           and i.rows > 0
         order by i.stamp desc limit 1),
       (select i.stamp from ingest.interval i
         where i.stream = s.stream
         order by i.stamp desc limit 1),
       (select i.stamp from ingest.interval i
         where i.stream = s.stream and i.state = 'published' and i.aside_at is null
         order by i.stamp desc limit 1)
  from unnest(enum_range(null::ingest.stream)) as s(stream)
 order by s.stream
"""

# Only files a visitor would still miss: older ones have left the public window.
_OVERDUE: LiteralString = """
select stream, stamp, aside_reason from ingest.interval
 where aside_at <= now() - %s and stamp >= now() - interval '1 day'
 order by stamp, stream
"""


@dataclass(frozen=True, slots=True)
class Overdue:
    """A file that is still set aside after ASIDE_OVERDUE."""

    stream: Stream
    stamp: datetime
    reason: str = field(compare=False)  # it can change from one try to the next

    def describe(self) -> str:
        return (
            f"{self.stream.value}: the file of {_utc(self.stamp)} is damaged and its repair"
            f" fails: {self.reason}; everything else is published"
        )


@dataclass(frozen=True, slots=True)
class Freshness:
    """One stream's newest stamps, and the database's time when they were read."""

    stream: Stream
    now: datetime
    published: datetime | None
    listed: datetime | None
    shown: datetime | None = None  # the newest published file, one without articles included

    @property
    def stale(self) -> bool:
        return self.published is None or self.now - self.published > STALE_AFTER

    def describe(self) -> str:
        """One line for the alarm's reader. Stream names and times only."""
        if self.published is None:
            have = f"{self.stream.value}: nothing is published"
        else:
            minutes = int((self.now - self.published).total_seconds() // 60)
            have = (
                f"{self.stream.value}: the newest published file is {_utc(self.published)},"
                f" {minutes} minutes old"
            )
        if self.shown and (self.published is None or self.shown > self.published):
            return f"{have}; the files published since, up to {_utc(self.shown)}, have no articles"
        if self.listed is None or (self.published and self.listed <= self.published):
            return f"{have}; the poller has seen nothing newer from GDELT"
        return (
            f"{have}; GDELT has listed files up to {_utc(self.listed)},"
            " so they are stuck on this node"
        )


def _utc(at: datetime) -> str:
    return f"{at:%Y-%m-%d %H:%M} UTC"


def read(conn: Connection) -> list[Freshness]:
    """Each stream's newest published stamp with articles, newest listed and newest published."""
    return [
        Freshness(Stream(row[0]), row[1], row[2], row[3], row[4])
        for row in conn.execute(_NEWEST).fetchall()
    ]


def overdue(conn: Connection) -> list[Overdue]:
    """The files whose repair is taking too long."""
    rows = conn.execute(_OVERDUE, (ASIDE_OVERDUE,)).fetchall()
    return [Overdue(Stream(row[0]), row[1], row[2]) for row in rows]


def ping(url: str | None, failure: str | None = None, *, opener: Opener | None = None) -> bool:
    """Tell the check that all is well, or, with `failure`, that it is not. Does nothing without
    a URL. Never raises: a failed ping must not stop publishing, and the next turn tries again.
    Only the error's type is logged, because its message can hold the URL, which is a secret."""
    if not url:
        return False
    send = opener or urllib.request.urlopen
    try:
        body = None
        if failure is not None:
            parts = urllib.parse.urlsplit(url)
            url = parts._replace(path=parts.path.rstrip("/") + "/fail").geturl()
            body = failure.encode()
        with send(url, body, timeout=PING_SECONDS):
            pass
    except Exception as error:
        log.warning("the Healthchecks.io ping failed: %s", type(error).__name__)
        return False
    return True


class Watch:
    """Reports which streams have stopped: at once when that changes, then every PING_EVERY."""

    def __init__(
        self,
        url: str | None,
        *,
        pinger: Pinger = ping,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._url = url
        self._pinger = pinger
        self._clock = clock
        self._started = clock()
        # Which streams were stale in the last report that got through, and when that was.
        self._sent: tuple[frozenset[Stream], float] | None = None
        self._logged: frozenset[Stream] = frozenset()
        self._told: frozenset[Overdue] = frozenset()  # already reported, and still overdue

    def check(self, conn: Connection) -> None:
        """Read the ledger and report. An error in the read is logged; it never stops a pass."""
        try:
            streams, aside = read(conn), overdue(conn)
        except Exception:
            if conn.broken:
                raise
            log.exception("could not read the streams' freshness")
            return
        self.report(streams, aside)

    def report(self, streams: Sequence[Freshness], aside: Sequence[Overdue] = ()) -> None:
        now = self._clock()
        late = [s for s in streams if s.stale]
        state = frozenset(s.stream for s in late)
        self._told &= {*aside}
        news = [file for file in aside if file not in self._told]
        if (state or news) and now - self._started < SETTLE:
            return
        if state != self._logged:
            if state:
                log.error("a stream has stopped: %s", "; ".join(s.describe() for s in late))
            else:
                log.info("both streams are fresh again")
            self._logged = state
        if not news and self._sent and self._sent[0] == state and now - self._sent[1] < PING_EVERY:
            return
        if self._pinger(self._url, "\n".join(s.describe() for s in [*late, *news]) or None):
            self._sent = (state, now)
            self._told |= {*news}
