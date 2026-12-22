"""The normal stats command runs as readonly against a real migrated PostgreSQL 18."""

import json
import os
import subprocess
import sys
from pathlib import Path

from . import test_0001_ingest as harness

Database = harness.Database
empty_db = harness.empty_db
server = harness.server

ROOT = Path(__file__).resolve().parents[3]
AS_OF = "2026-11-28T00:00:00Z"
START = "2026-11-26T00:00:00Z"
END = "2026-11-26T01:00:00Z"


def run_report(
    db: Database, start: str = START, end: str = END
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "apps.jobs.stats", "--start", start, "--end", end, "--as-of", AS_OF],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=False,
        env=os.environ
        | {
            "PGHOST": "127.0.0.1",
            "PGPORT": str(db.server.port),
            "PGDATABASE": db.name,
            "PGUSER": "postgres",
        },
    )


def test_recovery_never_erases_a_missed_grid_deadline(empty_db: Database) -> None:
    empty_db.up()
    empty_db.execute("""
        insert into ingest.interval(stream,stamp,url,listed_at,state,published_at)
        values ('english','2026-11-26 00:00Z','private-synthetic-a','2026-11-25 23:59Z',
                'published','2026-11-26 00:05Z'),
               ('english','2026-11-26 00:15Z','private-synthetic-b','2026-11-26 03:00Z',
                'published','2026-11-26 03:01Z'),
               ('translated','2026-11-26 00:15Z','private-synthetic-c','2026-11-26 00:15Z',
                'verified',null);
        insert into ingest.known_gap
            (stream, first_stamp, last_stamp, intervals, reason, recorded_at)
        values ('english','2026-11-26 00:45Z','2026-11-26 00:45Z',
                1,'synthetic','2026-11-26 01:00Z');
        insert into ingest.publish_pass(seq,started_at,finished_at,objects)
        values (1,'2026-11-26 00:04Z','2026-11-26 00:05Z',
                '{"puts":{"point":{"n":2,"bytes":200},"now":{"n":1,"bytes":24}}}'),
               (2,'2026-11-26 00:10Z',null,null),
               (3,'2026-11-26 00:18Z','2026-11-26 00:20Z',null);
        update ingest.interval set seq=1 where published_at='2026-11-26 00:05Z';
        update ingest.publish_pass set manifest_key='cdn/live/dt=2026-11-26/manifest/' ||
            repeat('a',32) || '.json' where seq=1;
        -- Damaged files, outside the report's window: one left out, two repaired in the last
        -- seven days, one repaired before that.
        insert into ingest.interval
            (stream,stamp,url,listed_at,state,aside_at,aside_reason,repaired_at)
        values ('english','2026-11-27 20:00Z','private-synthetic-d','2026-11-27 20:00Z','loaded',
                '2026-11-27 21:00Z','private-synthetic-reason',null),
               ('english','2026-11-27 20:15Z','private-synthetic-e','2026-11-27 20:00Z','loaded',
                null,null,'2026-11-27 21:00Z'),
               ('english','2026-11-22 20:15Z','private-synthetic-f','2026-11-22 20:00Z','loaded',
                null,null,'2026-11-22 21:00Z'),
               ('english','2026-11-02 20:15Z','private-synthetic-g','2026-11-02 20:00Z','loaded',
                null,null,'2026-11-02 21:00Z');
    """)
    result = run_report(empty_db)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == json.loads(
        (ROOT / "tests/fixtures/stats/operations.json").read_text()
    )
    assert "private" not in result.stdout


def test_empty_grid_and_unknown_publisher_measurements(empty_db: Database) -> None:
    empty_db.up()
    empty_db.execute("""
        insert into ingest.known_gap(stream,first_stamp,last_stamp,intervals,reason,recorded_at)
        values ('english','2026-11-26 00:00Z','2026-11-26 00:45Z',
                4,'synthetic','2026-11-26 01:00Z');
    """)
    result = run_report(empty_db)
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout)
    assert report["streams"]["english"]["expected"] == 0
    assert report["streams"]["translated"]["expected"] == 4
    assert report["publisher"] == {
        "completed_passes": 0,
        "measured_passes": 0,
        "puts": None,
        "bytes": None,
    }
    assert report["set_aside"] == {"now": 0, "repaired_7d": 0}


def test_reject_immature_window_without_partial_output(empty_db: Database) -> None:
    result = run_report(empty_db, "2026-11-27T00:00:00Z", "2026-11-27T00:15:00Z")
    assert result.returncode != 0
    assert not result.stdout


def test_old_or_malformed_pass_counters_are_unknown_and_explicit_zero_is_measured(
    empty_db: Database,
) -> None:
    empty_db.up()
    empty_db.execute("""
        insert into ingest.publish_pass(seq, started_at, finished_at, objects)
        values (1,'2026-11-26 00:00Z','2026-11-26 00:00Z','{"puts":{}}'),
               (2,'2026-11-26 00:20Z','2026-11-26 00:30Z',
                '{"puts":{"now":{"n":"unknown","bytes":150}}}'),
               (3,'2026-11-26 00:30Z','2026-11-26 01:00Z',
                '{"puts":{"now":{"n":1,"bytes":250}}}');
    """)
    result = run_report(empty_db)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["publisher"] == {
        "completed_passes": 2,
        "measured_passes": 1,
        "puts": 0,
        "bytes": 0,
    }
