"""Run both synthetic feeds through the worker and publisher on a loopback S3 transport."""

import hashlib
from collections.abc import Callable, Generator
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
from gdelt import Stream
from worker import dataplane, stamps
from worker.ledger import fence, publish, tier1
from worker.r2 import R2Store

from .signed_bucket import signed_bucket, tag


def finish[T](steps: Generator[Any, None, T]) -> T:
    while True:
        try:
            next(steps)
        except StopIteration as done:
            return done.value


def test_published_pointer_reaches_both_streams_over_bucket_scoped_http(
    conn: psycopg.Connection[Any],
    gkg_file: Callable[..., bytes],
    zipped: Callable[[bytes], bytes],
) -> None:
    files: dict[str, bytes] = {}
    stamp = datetime(2026, 11, 14, 14, tzinfo=UTC)
    now = stamp + timedelta(minutes=8)
    for stream in Stream:
        url = stamps.file_url(stream, stamp)
        data = zipped(gkg_file(stream, stamp, 12))
        files[url] = data
        md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
        fence.enlist(conn, [fence.Listing(stream, stamp, url, len(data), md5)], now=stamp)

    with signed_bucket() as (state, client):
        worker = R2Store({"raw": client, "lake": client})
        for _ in Stream:
            assert (
                finish(tier1.walk(conn, worker, files.__getitem__, clock=lambda: now))
                is tier1.Outcome.LOADED
            )
        public = R2Store({"lake": client, "cdn": client})
        plane = dataplane.DataPlane(dataplane.lake_reader(public.get))
        result = finish(publish.run_pass(conn, public, plane, clock=lambda: now))
        assert result.outcome is publish.Outcome.PUBLISHED
        assert state.puts[-1] == ("cdn/now.json", 200)
        first = public.read_pointer()
        captured = state.store.get("cdn/now.json")
        assert captured is not None and first is not None and first.etag == tag(captured)
        assert state.conditions == [("*", None)]
        snapshot = dataplane.cold_start(public.get)
        assert snapshot.now.seq == result.seq
        assert snapshot.intervals == {(stream, stamp) for stream in Stream}
        cut = now + timedelta(hours=2)
        second = finish(publish.run_pass(conn, public, plane, clock=lambda: cut))
        assert (
            second.outcome is publish.Outcome.PUBLISHED
            and second.seq is not None
            and result.seq is not None
            and second.seq > result.seq
        )
        assert not public.put_pointer_if(first.data, first.etag).applied
        assert state.conditions == [("*", None), (None, first.etag), (None, first.etag)]
        latest = dataplane.cold_start(public.get)
        assert latest.now.seq == second.seq
        assert latest.intervals == snapshot.intervals
        assert {p.split("/")[0] for p, _ in state.puts} == {
            "raw",
            "lake",
            "cdn",
        }
