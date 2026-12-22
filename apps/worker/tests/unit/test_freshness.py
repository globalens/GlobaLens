"""The dead-man switch: what it says of each stream and when, and its ping, which does nothing
without a URL, never raises and never logs the URL. No network: the opener is a stand-in."""

import http.client
import logging
import urllib.error
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from gdelt import Stream
from worker import freshness
from worker.freshness import PING_EVERY, SETTLE, Freshness, Overdue, Watch

SECRET = "https://hc-ping.test/0f1e2d3c-secret-uuid"


class Opener:
    def __init__(self, error: Exception | None = None) -> None:
        self.calls: list[tuple[str, bytes | None, float]] = []
        self.error = error

    def __call__(self, url: str, data: bytes | None = None, *, timeout: float) -> Any:
        self.calls.append((url, data, timeout))
        if self.error is not None:
            raise self.error
        return self

    def __enter__(self) -> "Opener":
        return self

    def __exit__(self, *_: object) -> None:
        return None


def test_without_a_url_nothing_is_pinged() -> None:
    opener = Opener()
    assert not freshness.ping(None, opener=opener)
    assert not freshness.ping("", opener=opener)
    assert opener.calls == []


def test_with_a_url_it_is_pinged_once_with_a_time_limit() -> None:
    opener = Opener()
    assert freshness.ping(SECRET, opener=opener)
    assert opener.calls == [(SECRET, None, freshness.PING_SECONDS)]


@pytest.mark.parametrize(
    ("url", "failing"),
    [
        (SECRET, SECRET + "/fail"),
        (SECRET + "/", SECRET + "/fail"),
        ("https://hc-ping.test/key/slug?create=1", "https://hc-ping.test/key/slug/fail?create=1"),
    ],
)
def test_a_failure_goes_to_the_checks_fail_address_with_its_reason(url: str, failing: str) -> None:
    opener = Opener()
    assert freshness.ping(url, "translated: stopped", opener=opener)
    assert opener.calls == [(failing, b"translated: stopped", freshness.PING_SECONDS)]


@pytest.mark.parametrize(
    "error",
    [
        urllib.error.URLError("no route"),
        TimeoutError(),
        ValueError("bad url"),
        http.client.BadStatusLine("garbage"),
        http.client.LineTooLong("header line"),
        http.client.InvalidURL(f"URL can't contain control characters. {SECRET!r}"),
        RuntimeError("anything else"),
    ],
)
def test_a_failed_ping_is_logged_without_the_url_and_never_raises(
    error: Exception, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="worker.freshness"):
        assert not freshness.ping(SECRET, opener=Opener(error))
        assert not freshness.ping(SECRET, "translated: stopped", opener=Opener(error))
    assert "ping failed" in caplog.text
    assert "hc-ping" not in caplog.text and "secret" not in caplog.text


# --- When it speaks ------------------------------------------------------------------------

START = datetime(2026, 11, 14, 0, 0, tzinfo=UTC)
Q = timedelta(minutes=15)
EN, TR = Stream.ENGLISH, Stream.TRANSLATED


class Sent:
    """The pinger's stand-in: what was sent, when, and whether it gets through."""

    def __init__(self) -> None:
        self.now = 0.0
        self.up = True
        self.sent: list[tuple[float, str | None]] = []

    def __call__(self, url: str | None, failure: str | None) -> bool:
        assert url == SECRET
        self.sent.append((self.now, failure))
        return self.up

    def watch(self) -> Watch:
        return Watch(SECRET, pinger=self, clock=lambda: self.now)


def fresh(at: datetime, **ages: int) -> list[Freshness]:
    """Both streams, each with a newest published stamp some minutes old."""
    return [Freshness(s, at, *[at - timedelta(minutes=ages.get(s.value, 5))] * 2) for s in Stream]


def replay(delay: dict[Stream, timedelta], stop: dict[Stream, datetime], hours: int) -> Sent:
    """The publisher's loop, every 30 seconds, over a feed whose files reach the public site
    `delay` after their stamp until `stop`. An hourly tidy-up commits throughout; it is not
    even an input here, which is the point."""
    sent = Sent()
    watch = sent.watch()
    for tick in range(hours * 120):
        sent.now = tick * 30.0
        now = START + timedelta(seconds=sent.now)
        streams: list[Freshness] = []
        for s in Stream:
            count = (min(now, stop.get(s, now)) - delay[s] - START) // Q
            newest = START + count * Q
            streams.append(Freshness(s, now, newest, newest))
        watch.report(streams)
    return sent


USUAL = {EN: timedelta(minutes=-8), TR: timedelta(minutes=8)}


@pytest.mark.parametrize("stopped", [(EN,), (TR,), (EN, TR)])
def test_a_stopped_stream_is_reported_within_the_hour(stopped: tuple[Stream, ...]) -> None:
    stop = START + timedelta(hours=3)
    sent = replay(USUAL, dict.fromkeys(stopped, stop), hours=24)
    failures = [(START + timedelta(seconds=at), text) for at, text in sent.sent if text]
    for stream in Stream:
        named = [at for at, text in failures if stream.value in text]
        if stream not in stopped:
            assert not named
            continue
        delay = USUAL[stream]
        last_file_out = START + (stop - delay - START) // Q * Q + delay
        assert timedelta(minutes=30) < named[0] - last_file_out <= timedelta(hours=1)
    assert "nothing newer from GDELT" in failures[0][1]
    after = [text for at, text in sent.sent if START + timedelta(seconds=at) >= failures[0][0]]
    assert all(after), "it said all was well after the feed had stopped"


@pytest.mark.parametrize("late", [timedelta(minutes=m) for m in (5, 15, 25)])
def test_a_late_feed_raises_no_alarm(late: timedelta) -> None:
    sent = replay({s: usual + late for s, usual in USUAL.items()}, {}, hours=24)
    assert sent.sent and not [text for _, text in sent.sent if text]


def test_it_reports_every_few_minutes_and_at_once_when_the_state_changes() -> None:
    sent = Sent()
    watch = sent.watch()
    for now, ages in [
        (SETTLE, {}),
        (SETTLE + PING_EVERY - 1, {}),
        (SETTLE + PING_EVERY, {}),
        (SETTLE + PING_EVERY + 1, {"translated": 51}),
        (SETTLE + PING_EVERY + 2, {"translated": 51}),
        (SETTLE + PING_EVERY + 3, {"english": 51, "translated": 51}),
        (SETTLE + PING_EVERY + 4, {}),
    ]:
        sent.now = now
        watch.report(fresh(START, **ages))
    assert [(at - SETTLE, bool(text)) for at, text in sent.sent] == [
        (0, False),
        (PING_EVERY, False),
        (PING_EVERY + 1, True),
        (PING_EVERY + 3, True),
        (PING_EVERY + 4, False),
    ]


def test_a_report_that_did_not_get_through_is_sent_again_on_the_next_turn() -> None:
    sent = Sent()
    watch = sent.watch()
    sent.up = False
    watch.report(fresh(START))
    sent.up, sent.now = True, 30.0
    watch.report(fresh(START))
    sent.now = 60.0
    watch.report(fresh(START))
    assert [at for at, _ in sent.sent] == [0.0, 30.0]


def test_a_publisher_that_has_just_started_is_silent_until_it_had_time_to_catch_up() -> None:
    sent = Sent()
    watch = sent.watch()
    watch.report(fresh(START, english=300, translated=300))
    sent.now = SETTLE - 1
    watch.report(fresh(START, english=300, translated=300))
    assert not sent.sent
    sent.now = SETTLE
    watch.report(fresh(START, english=300, translated=300))
    assert [bool(text) for _, text in sent.sent] == [True]


def test_the_alarm_says_which_side_stopped() -> None:
    old = START - timedelta(minutes=50)
    ours = Freshness(EN, START, old, START)
    theirs = Freshness(TR, START, old, old)
    never = Freshness(TR, START, None, None)
    empty = Freshness(EN, START, old, START, START)
    assert "stuck" not in empty.describe() and "have no articles" in empty.describe()
    assert "GDELT has listed files up to 2026-11-14 00:00 UTC" in ours.describe()
    assert "50 minutes old" in ours.describe() and "stuck on this node" in ours.describe()
    assert "nothing newer from GDELT" in theirs.describe()
    assert "nothing is published" in never.describe() and never.stale


def test_the_state_is_logged_once_even_without_an_address(
    caplog: pytest.LogCaptureFixture,
) -> None:
    now = SETTLE
    watch = Watch(None, clock=lambda: now)
    now += SETTLE
    with caplog.at_level(logging.INFO, logger="worker.freshness"):
        for ages in ({"english": 51}, {"english": 52}, {}, {}):
            watch.report(fresh(START, **ages))
    assert [r.levelname for r in caplog.records] == ["ERROR", "INFO"]


# --- A damaged file that cannot be repaired --------------------------------------------------


def test_a_file_that_stays_aside_is_told_once_and_does_not_hold_the_check_down() -> None:
    sent = Sent()
    watch = sent.watch()
    stuck = Overdue(EN, START, "the zip cannot be opened")
    for tick in range(120):  # an hour of turns
        sent.now = SETTLE + tick * 30.0
        # The reason may change from one try to the next: it is still the same file.
        watch.report(fresh(START), [Overdue(EN, START, f"try {tick}")] if tick else [stuck])
    told = [(at, text) for at, text in sent.sent if text]
    assert [at for at, _ in told] == [SETTLE]
    assert told[0][1] is not None and "the zip cannot be opened" in told[0][1]
    assert sent.sent[1] == (SETTLE + PING_EVERY, None), "green again at the next report"
    # A second file is news.
    watch.report(fresh(START), [stuck, Overdue(TR, START, "HTTP 404")])
    assert sent.sent[-1][1] is not None
    assert "translated" in sent.sent[-1][1] and "english" not in sent.sent[-1][1]


def test_a_stuck_file_is_told_again_when_the_report_did_not_get_through() -> None:
    sent = Sent()
    watch = sent.watch()
    stuck = [Overdue(EN, START, "HTTP 404")]
    watch.report(fresh(START), stuck)
    assert sent.sent == [], "a publisher that has just started may only be catching up"
    sent.now, sent.up = SETTLE, False
    watch.report(fresh(START), stuck)
    sent.now, sent.up = SETTLE + 30, True
    watch.report(fresh(START), stuck)
    watch.report(fresh(START), stuck)
    assert [at for at, text in sent.sent if text] == [SETTLE, SETTLE + 30]


def test_a_stream_that_stops_is_reported_even_while_a_file_is_stuck() -> None:
    sent = Sent()
    watch = sent.watch()
    stuck = [Overdue(TR, START, "HTTP 404")]
    sent.now = SETTLE
    watch.report(fresh(START), stuck)
    sent.now += 30
    watch.report(fresh(START, english=55), stuck)
    assert sent.sent[-1][1] is not None and "english: the newest" in sent.sent[-1][1]
