"""Synthetic, fixed-week checks using the actual reporting CLI and migrated PostgreSQL."""

import json
import os
import subprocess
import sys
from pathlib import Path

import psycopg
import pytest

from . import test_0001_ingest as harness

server = harness.server
empty_db = harness.empty_db
ROOT = Path(__file__).resolve().parents[3]
START = "2026-11-16T00:00:00Z"
CUTOFF = "2026-11-23T00:15:00Z"


def run(db: harness.Database, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "apps.jobs.stats", *args],
        cwd=ROOT,
        env=os.environ
        | {"PGHOST": "127.0.0.1", "PGPORT": str(db.server.port), "PGDATABASE": db.name},
        capture_output=True,
        text=True,
        check=False,
    )


def test_exact_week_threshold_and_specific_finished_pass(empty_db: harness.Database) -> None:
    db = empty_db
    db.up()
    db.execute("""
        insert into ingest.publish_pass(seq, started_at, finished_at, manifest_key)
        select n+10, stamp, stamp + interval '30 min',
               'cdn/live/dt=2026-11-16/manifest/' || repeat('a',32) || '.json'
        from generate_series(-1,672) g(n)
        cross join lateral (select timestamptz '2026-11-16' + n * interval '15 min' stamp) t;
        insert into ingest.interval(stream, stamp, url, listed_at, state, seq, published_at)
        select s, started_at,'synthetic.invalid',started_at,'published',seq,finished_at
        from ingest.publish_pass cross join unnest(enum_range(null::ingest.stream)) s;
        -- Seven translated misses. The remaining 665 arrive exactly at their deadline.
        delete from ingest.interval where stream='translated' and seq=10;
        update ingest.interval set state='gap', published_at=null
        where stream='translated' and seq=11;
        insert into ingest.known_gap(stream, first_stamp,last_stamp,intervals,reason,recorded_at)
        values ('translated','2026-11-16 00:15Z','2026-11-16 00:15Z',1,'synthetic local timeout',
                '2026-11-23 00:15Z');
        update ingest.interval set seq=9000 where stream='translated' and seq=12;
        insert into ingest.publish_pass(seq,started_at) values (9001,'2026-11-16');
        update ingest.interval set seq=9001 where stream='translated' and seq=13;
        update ingest.interval set published_at=published_at+interval '1s'
        where stream='translated' and seq=14;
        update ingest.interval set seq=10 where stream='translated' and seq=15;
        update ingest.interval set state='loaded' where stream='translated' and seq=16;
    """)
    args = ("--soak-start", START, "--as-of", CUTOFF)
    result = run(db, *args)
    assert result.returncode == 3, result.stderr
    body = json.loads(result.stdout)
    assert body["start"] == START and body["end"] == "2026-11-23T00:00:00Z"
    assert body["as_of"] == CUTOFF and body["basis"] == "ledger"
    assert body["meets_99_percent"] is False
    assert body["streams"] == {
        "english": {"on_time": 672, "scheduled": 672, "meets_99_percent": True},
        "translated": {"on_time": 665, "scheduled": 672, "meets_99_percent": False},
    }
    # Restore the same seven losses as overlapping recorded gaps. The ordinary mature
    # public document must keep all of them in freshness, but exclude them from completeness.
    db.execute("""
        insert into ingest.known_gap(stream,first_stamp,last_stamp,intervals,reason,recorded_at)
        values ('translated','2026-11-16','2026-11-16 01:30Z',7,'synthetic','2026-11-23')
    """)
    mature = run(db, "--start", START, "--end", body["end"], "--as-of", "2026-11-24T00:00:00Z")
    assert mature.returncode == 0, mature.stderr
    rates = json.loads(mature.stdout)["streams"]["translated"]
    assert (rates["grid_30m"], rates["complete_24h"], rates["expected"]) == (665, 665, 665)
    assert (rates["ledger_30m"], rates["expected"] + rates["known_gaps"]) == (665, 672)
    db.execute("update ingest.interval set state='published' where stream='translated' and seq=16")
    result = run(db, *args)
    assert result.returncode == 0, result.stderr
    body = json.loads(result.stdout)
    assert body["meets_99_percent"] is True and body["streams"]["translated"]["on_time"] == 666
    # UTC offsets denote the same fixed window.
    offset = run(db, "--soak-start", "2026-11-15T16:00:00-08:00", "--as-of", CUTOFF)
    assert offset.stdout == result.stdout


def test_reads_only_committed_evidence_inside_the_deadline(empty_db: harness.Database) -> None:
    db = empty_db
    db.up()
    args = ("--soak-start", START, "--as-of", CUTOFF)
    # The second slot has matching interval/pass timestamps one second past its deadline.
    with psycopg.connect(
        host="127.0.0.1", port=db.server.port, dbname=db.name, user="worker"
    ) as conn:
        conn.execute("""
            insert into ingest.publish_pass(seq,started_at,finished_at,manifest_key)
            select n+1, stamp, stamp + interval '30 min' + n * interval '1 second',
                   'cdn/live/dt=2026-11-16/manifest/' || repeat('a',32) || '.json'
            from (values (0,timestamptz '2026-11-16'),
                         (1,timestamptz '2026-11-16 00:15Z')) t(n,stamp)
        """)
        conn.execute("""
            insert into ingest.interval(stream,stamp,url,listed_at,state,seq,published_at)
            select 'english',started_at,'synthetic.invalid',started_at,'published',seq,finished_at
            from ingest.publish_pass
        """)
        # Even a recorded gap overlapping a real on-time publication does not erase it.
        conn.execute("""
            insert into ingest.known_gap(stream,first_stamp,last_stamp,intervals,reason)
            values ('english','2026-11-16','2026-11-16 00:15Z',2,'synthetic overlap')
        """)
        pending = run(db, *args)
        assert (
            pending.returncode == 3
            and json.loads(pending.stdout)["streams"]["english"]["on_time"] == 0
        )
    committed = run(db, *args)
    assert committed.returncode == 3
    assert json.loads(committed.stdout)["streams"]["english"]["on_time"] == 1


@pytest.mark.parametrize(
    "args",
    [
        ("--soak-start", START, "--as-of", "2026-11-23T00:14:59Z"),
        ("--soak-start", "2026-11-16T00:01:00Z", "--as-of", CUTOFF),
        ("--soak-start", START, "--as-of", "2099-01-01T00:00:00Z"),
        ("--soak-start", START, "--start", START, "--end", "2026-11-17T00:00:00Z"),
    ],
)
def test_invalid_week_never_prints_a_verdict(
    empty_db: harness.Database, args: tuple[str, ...]
) -> None:
    result = run(empty_db, *args)
    assert result.returncode in (1, 2) and not result.stdout
