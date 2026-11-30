"""Guarded report history on a disposable migrated PostgreSQL 18."""

import json
from pathlib import Path

import pytest
from worker.guard import PointerMissing

from apps.jobs.reports.guard import Source, eligible

from . import test_0001_ingest as harness

Database = harness.Database
empty_db = harness.empty_db
server = harness.server


def test_reports_require_matching_finished_history_and_allow_normal_progress(
    empty_db: Database, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert empty_db.dbmate("up").returncode == 0
    lock = tmp_path / "prod.lock"
    lock.write_text('primary = "paid"')
    public = tmp_path / "now.json"
    monkeypatch.setenv("GL_PROD_LOCK", str(lock))
    monkeypatch.setenv("GL_NOW_JSON", str(public))
    monkeypatch.setenv("GL_NODE", "paid")
    monkeypatch.setenv("PGHOST", "127.0.0.1")
    monkeypatch.setenv("PGPORT", str(empty_db.server.port))
    monkeypatch.setenv("PGDATABASE", empty_db.name)
    key = "live/dt=2026-11-28/manifest/" + "a" * 32 + ".json"
    another = key.replace("a" * 32, "b" * 32)
    with pytest.raises(PointerMissing, match="absent"):
        eligible()
    public.write_text(json.dumps({"seq": 1, "manifest": key}))
    empty_db.execute(
        "insert into ingest.publish_pass(seq,manifest_key) values(1,'cdn/" + key + "')"
    )
    with pytest.raises(ValueError, match="disagree"):
        eligible()
    empty_db.execute("update ingest.publish_pass set finished_at=now() where seq=1")
    first = eligible()
    assert first == Source(0, 1, key)
    empty_db.execute(
        "insert into ingest.publish_pass(seq,manifest_key,finished_at) values(2,'cdn/"
        + another
        + "',now())"
    )
    with pytest.raises(ValueError, match="disagree"):
        eligible(first)  # stale cached pointer
    public.write_text(json.dumps({"seq": 2, "manifest": another}))
    assert eligible(first) == Source(0, 2, another)
    with pytest.raises(ValueError, match="disagree"):
        eligible(Source(0, 1, another))  # same sequence on a different restored history
    public.write_text(json.dumps({"seq": 2, "manifest": another, "epoch": 1}))
    with pytest.raises(ValueError):
        eligible()
    lock.write_text('primary = "free"')
    with pytest.raises(ValueError, match="refused"):
        eligible()
    lock.write_text('primary="paid"\n[drill]\nnode="paid"\nservices=["reports"]')
    with pytest.raises(ValueError, match="refused"):
        eligible()
