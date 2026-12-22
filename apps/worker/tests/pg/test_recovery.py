"""A lost database, rebuilt: the backup, the journal, and the role guard that uses both.

The database is a real PostgreSQL 18, and "lost" is what a reinstalled node has: the migrated
tables, empty. The store survives, as R2 does. Backups are encrypted with the real age. The files
are synthetic (`.example` outlets), and the property test (`test_publish_histories.py`) loses the
database at every other point of a pass.
"""

import json
import os
import subprocess
import sys
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Protocol

import psycopg
import pytest
from gdelt import Stream, parse_gkg
from psycopg.rows import dict_row
from worker import backup, dataplane, lake, manifest, recovery
from worker.ledger import keys, publish
from worker.ledger.publish import Outcome
from worker.store import FolderStore

Connection = psycopg.Connection[tuple[Any, ...]]
Build = Callable[..., bytes]
EN = Stream.ENGLISH
Q = timedelta(minutes=15)


class Database(Protocol):
    def dsn(self, role: str) -> str: ...


class Node:
    """The parts of the paid node that matter here, on the real clock, because the guard runs as
    a process of its own."""

    def __init__(
        self, admin: Connection, database: Database, connect: Any, build: Build, root: Path
    ) -> None:
        self.admin, self.database, self.connect, self.build = admin, database, connect, build
        self.root = root
        self.store = FolderStore(root / "store")
        now = datetime.now(UTC)
        self.start = now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=6)

    def load(self, stream: Stream, stamp: datetime) -> None:
        parsed = parse_gkg(self.build(stream, stamp, 4))
        facts, display = lake.build(parsed.rows, parsed.stats)
        facts_key, display_key = keys.lake_keys(stream, stamp, facts, display)
        self.store.put(facts_key, facts)
        self.store.put(display_key, display)
        self.admin.execute(
            "insert into ingest.interval (stream, stamp, url, size, md5, state, listed_at,"
            " loaded_at, raw_key, parquet_key, rows) values"
            " (%s::ingest.stream, %s, %s, 7, 'x', 'loaded', %s, now(), 'raw/x', %s, 4)"
            " on conflict (stream, stamp) do update set state = 'loaded',"
            "  loaded_at = now(), parquet_key = excluded.parquet_key",
            (stream.value, stamp, f"https://gdelt.test/{stamp:%H%M}", stamp, facts_key),
        )

    def publish(self, *numbers: int) -> int:
        """Load both streams of these quarter hours and publish them in one pass."""
        for number in numbers:
            for stream in Stream:
                self.load(stream, self.start + number * Q)
        with self.connect_worker() as conn:
            plane = dataplane.DataPlane(dataplane.lake_reader(self.store.get))
            result = publish.run(conn, self.store, plane)
        assert result.outcome is Outcome.PUBLISHED and result.seq is not None
        return result.seq

    def connect_worker(self) -> Connection:
        conn: Connection = self.connect()
        return conn

    def table(self, name: str) -> list[dict[str, Any]]:
        with self.admin.cursor(row_factory=dict_row) as cursor:
            if name == "publish_pass":
                cursor.execute("select * from ingest.publish_pass order by seq")
            else:
                cursor.execute("select * from ingest.interval order by stamp, stream")
            return cursor.fetchall()

    def lose_the_database(self) -> None:
        self.admin.execute("truncate ingest.interval, ingest.publish_pass")

    def environ(self, **more: str) -> dict[str, str]:
        lock = self.root / "prod.lock"
        lock.write_text('primary = "paid"\n', encoding="utf-8")
        return {
            "GL_NODE": "paid",
            "GL_PROD_LOCK": str(lock),
            "GL_NOW_JSON": str(self.root / "store" / "cdn" / "now.json"),
            "GL_DATABASE_URL": self.database.dsn("worker"),
            "GL_STORE_DIR": str(self.root / "store"),
            "PATH": os.environ["PATH"],
            "PYTHONPATH": os.environ.get("PYTHONPATH", ""),  # the same code as this process
            **more,
        }

    def guard(self, service: str, **more: str) -> subprocess.CompletedProcess[str]:
        """What the deployer and every start of the container run."""
        command = ["-m", "worker.guard", service, "--", sys.executable, "-c", "print('started')"]
        return subprocess.run(
            [sys.executable, *command],
            env=self.environ(**more), capture_output=True, text=True, timeout=60, check=False,
        )  # fmt: skip


@pytest.fixture
def node(
    admin: Connection,
    database: Database,
    connect: Callable[[], Connection],
    gkg_file: Build,
    tmp_path: Path,
) -> Node:
    return Node(admin, database, connect, gkg_file, tmp_path)


@pytest.fixture
def key(tmp_path: Path) -> Path:
    path = tmp_path / "backup_key"
    subprocess.run(["age-keygen", "-o", str(path)], check=True, capture_output=True, timeout=30)
    return path


def test_a_publisher_starts_again_after_its_database_was_lost(node: Node) -> None:
    """With nothing newer than the public files: no backup, no key. It uses only what the guard
    had before the recovery existed, so it can run against that code, which refuses."""
    node.publish(0, 1)
    seq = node.publish(2)
    before = [(r["stream"], r["stamp"], r["seq"]) for r in node.table("interval")]
    node.lose_the_database()
    done = node.guard("publish")
    assert (done.returncode, done.stdout) == (0, "started\n"), done.stderr
    assert [(r["stream"], r["stamp"], r["seq"]) for r in node.table("interval")] == before
    assert [r["seq"] for r in node.table("publish_pass")] == [seq - 1, seq]


def backed_up(node: Node, key: Path) -> dict[str, str]:
    """Run the nightly backup as the timer does. Returns the settings that name it."""
    settings = {"GL_BACKUP_KEY_FILE": str(key), "GL_BACKUP_DIR": str(node.root / "exports")}
    environ = node.environ(**settings) | {"GL_DATABASE_URL": node.database.dsn("readonly")}
    done = subprocess.run(
        [sys.executable, "-m", "worker.backup"],
        env=environ, capture_output=True, text=True, timeout=60, check=False,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr
    return settings


def test_an_older_backup_and_the_journal_give_back_everything(node: Node, key: Path) -> None:
    """The backup is two passes old. Nothing that was published is lost or published twice."""
    dead = node.start - 3 * Q
    node.admin.execute(
        "insert into ingest.interval (stream, stamp, url, state, listed_at, last_error)"
        " values ('english', %s, 'https://gdelt.test/dead', 'dead', %s, 'not a zip')",
        (dead, dead),
    )
    node.publish(0, 1)
    node.load(EN, node.start + 2 * Q)  # loaded when the backup was made, published after it
    settings = backed_up(node, key)
    node.publish(2, 3)
    node.publish(5)  # quarter hour 4 is still on its way when the database goes
    rows, passes = node.table("interval"), node.table("publish_pass")
    public = node.store.get("cdn/now.json")

    node.lose_the_database()
    # The others do not start on an empty ledger, whichever container comes first.
    assert node.guard("poll", **settings).returncode == 75
    done = node.guard("publish", **settings)
    assert (done.returncode, done.stdout) == (0, "started\n"), done.stderr
    assert "from the backup of" in done.stderr
    assert node.guard("poll", **settings).returncode == 0

    found = {(r["stream"], r["stamp"]): r for r in node.table("interval")}
    # The commit's own time is a moment later than the journal's, and nothing is ever attempted
    # again on a published row.
    apart = {"published_at", "next_attempt_at"}
    for row in rows:
        now = found.pop((row["stream"], row["stamp"]))
        assert {k: v for k, v in now.items() if k not in apart} == {
            k: v for k, v in row.items() if k not in apart
        }
    late = node.start + 4 * Q
    holes = {(s, st): r["state"] for (s, st), r in found.items()}
    assert {("english", late), ("translated", late)} <= set(holes)
    assert set(holes.values()) == {"listed"}
    assert [(p["seq"], p["manifest_key"], p["started_at"]) for p in node.table("publish_pass")] == [
        (p["seq"], p["manifest_key"], p["started_at"]) for p in passes
    ]
    assert node.store.get("cdn/now.json") == public  # a recovery publishes nothing itself

    # The next pass goes on: the next number, and every quarter hour once.
    seq = node.publish(4)
    assert seq == passes[-1]["seq"] + 1
    cold = dataplane.cold_start(node.store.get)
    assert cold.now.seq == seq
    assert {stamp for _, stamp in cold.intervals} == {node.start + n * Q for n in range(6)}


def test_a_file_that_came_late_after_the_newest_backup_is_looked_for_again(
    node: Node, key: Path
) -> None:
    """Nothing was published since the backup, so there is nothing to replay. A file before the
    newest one arrived after it all the same, and the poller only looks forward."""
    node.publish(0)
    node.publish(2)
    settings = backed_up(node, key)
    node.load(EN, node.start + Q)
    node.lose_the_database()
    done = node.guard("publish", **settings)
    assert done.returncode == 0, done.stderr
    states = {(r["stream"], r["stamp"]): r["state"] for r in node.table("interval")}
    assert states[(EN.value, node.start + Q)] == "listed"


def test_a_backup_made_just_before_a_commit_does_not_hide_that_pass(node: Node, key: Path) -> None:
    """The backup has the number of the pass that `now.json` names, and not what it published."""
    node.publish(0)
    for stream in Stream:
        node.load(stream, node.start + Q)
    with node.connect_worker() as conn:
        plane = dataplane.DataPlane(dataplane.lake_reader(node.store.get))
        steps = publish.run_pass(conn, node.store, plane)
        while next(steps).point is not publish.Point.COMMIT:
            pass
        settings = backed_up(node, key)
        with pytest.raises(StopIteration) as done:
            next(steps)
        assert done.value.value.outcome is Outcome.PUBLISHED
    before = [(r["stream"], r["stamp"], r["state"], r["seq"]) for r in node.table("interval")]
    node.lose_the_database()
    guard = node.guard("publish", **settings)
    assert guard.returncode == 0 and "from the backup of" in guard.stderr, guard.stderr
    after = [(r["stream"], r["stamp"], r["state"], r["seq"]) for r in node.table("interval")]
    assert after == before


def test_a_backup_that_cannot_be_read_gives_way_to_an_older_one(node: Node, key: Path) -> None:
    node.publish(0)
    settings = backed_up(node, key)
    (good,) = (node.root / "exports" / "ledger").iterdir()
    good.with_name("29990101T000000Z.age").write_bytes(good.read_bytes()[:-20])
    good.with_name("29990102T000000Z.age").write_bytes(b"not a backup")
    node.publish(1)
    node.lose_the_database()
    done = node.guard("publish", **settings)
    assert done.returncode == 0, done.stderr
    assert done.stderr.count("recovery from ledger/2999") == 2
    assert "from the backup of" in done.stderr


def test_an_older_copy_of_the_database_is_brought_forward(node: Node) -> None:
    """A provider's snapshot, say: the ledger is not empty, only behind."""
    node.publish(0)
    node.admin.execute("create table public.old_i as table ingest.interval")
    node.admin.execute("create table public.old_p as table ingest.publish_pass")
    try:
        node.publish(1)
        rows = node.table("interval")
        node.lose_the_database()
        node.admin.execute("insert into ingest.interval select * from public.old_i")
        node.admin.execute("insert into ingest.publish_pass select * from public.old_p")
        assert node.guard("publish").returncode == 0
        found = node.table("interval")
        assert [(r["stamp"], r["seq"]) for r in found] == [(r["stamp"], r["seq"]) for r in rows]
    finally:
        node.admin.execute("drop table public.old_i, public.old_p")


def test_a_ledger_with_another_history_is_refused_and_left_alone(node: Node) -> None:
    node.publish(0)
    node.publish(1)
    node.lose_the_database()
    node.admin.execute(
        "insert into ingest.publish_pass (seq, manifest_key, finished_at)"
        " values (1, 'cdn/live/dt=2026-01-01/manifest/other.json', now())"
    )
    before = node.table("publish_pass")
    done = node.guard("publish")
    assert done.returncode == 75 and "was never public" in done.stderr
    assert node.table("publish_pass") == before and node.table("interval") == []


def test_a_broken_journal_is_refused_and_changes_nothing(node: Node) -> None:
    node.publish(0)
    first = manifest.read_now(node.store.get("cdn/now.json") or b"").journal
    node.publish(1)
    path = node.root / "store" / "cdn" / str(first)
    path.write_bytes(path.read_bytes().replace(b'"rows":4', b'"rows":5'))
    node.lose_the_database()
    done = node.guard("publish")
    assert done.returncode == 75 and "is not the hash of its bytes" in done.stderr
    assert node.table("publish_pass") == [] and node.table("interval") == []


def test_an_empty_ledger_is_not_backed_up(node: Node, key: Path) -> None:
    """Just after a loss it would become the newest backup."""
    environ = node.environ(GL_BACKUP_KEY_FILE=str(key), GL_BACKUP_DIR=str(node.root / "exports"))
    done = subprocess.run(
        [sys.executable, "-m", "worker.backup"],
        env=environ, capture_output=True, text=True, timeout=60, check=False,
    )  # fmt: skip
    assert done.returncode == 1 and "nothing to back up" in done.stderr
    assert not (node.root / "exports").exists()


def test_the_journal_holds_no_title_and_no_article_link(node: Node) -> None:
    node.publish(0)
    name = manifest.read_now(node.store.get("cdn/now.json") or b"").journal
    data = node.store.get(f"cdn/{name}")
    assert data is not None and b".example" not in data
    assert set(json.loads(data)["intervals"][0]) == {
        "stream", "stamp", "url", "size", "md5", "rows", "raw_key", "parquet_key", "listed_at",
        "loaded_at",
    }  # fmt: skip


def recovered(node: Node, *backups: bytes, monkeypatch: pytest.MonkeyPatch) -> str | None:
    """Recover with these backups, the newest first. They are not encrypted here."""

    class Nights:
        def names(self) -> list[str]:
            return [str(n) for n in range(len(backups))]

        def get(self, name: str) -> bytes:
            return backups[int(name)]

        def put(self, name: str, data: bytes) -> None:
            raise AssertionError(name)

    def plain(data: bytes, key: Path) -> bytes:
        return data

    monkeypatch.setattr(backup, "unseal", plain)
    return recovery.recover(node.connect_worker(), node.store, Nights(), Path("unused"))


def test_a_pointer_that_names_the_journal_of_another_pass_is_refused(
    node: Node, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The older entry is whole and leads back to the first pass. Followed from here it would
    rebuild the ledger without the newest pass, and call it complete."""
    node.publish(0)
    older = node.store.get("cdn/now.json")
    node.publish(1)
    newer = node.store.get("cdn/now.json")
    assert older is not None and newer is not None
    mixed = replace(manifest.read_now(newer), journal=manifest.read_now(older).journal)
    node.store.put("cdn/now.json", mixed.bytes())
    node.lose_the_database()
    with pytest.raises(recovery.Failed, match="not the journal of the pass"):
        recovered(node, monkeypatch=monkeypatch)
    assert node.table("interval") == [] and node.table("publish_pass") == []


def test_a_backup_of_another_history_with_the_same_numbers_is_refused(
    node: Node, monkeypatch: pytest.MonkeyPatch
) -> None:
    node.publish(0)
    node.publish(1)
    rows = [(r["stream"], r["stamp"], r["seq"]) for r in node.table("interval")]
    public = node.store.get("cdn/now.json")
    assert public is not None
    node.lose_the_database()
    (node.root / "store" / "cdn" / "now.json").unlink()
    node.publish(5)
    seq = node.publish(6)
    foreign = backup.pack(node.connect_worker())
    assert seq == manifest.read_now(public).seq
    node.store.put("cdn/now.json", public)
    node.lose_the_database()
    # It is passed over, and the journal alone gives back the history that is public.
    done = recovered(node, foreign, monkeypatch=monkeypatch)
    assert done is not None and "from no backup" in done
    assert [(r["stream"], r["stamp"], r["seq"]) for r in node.table("interval")] == rows


def test_the_right_backup_is_enough_when_the_journal_is_harmed(
    node: Node, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The backup has the public pass already, so no chain is followed. A check that refused this
    backup would go unnoticed as long as the journal alone can bring everything back."""
    node.publish(0)
    seq = node.publish(1)
    rows = [(r["stream"], r["stamp"], r["seq"]) for r in node.table("interval")]
    good = backup.pack(node.connect_worker())
    for entry in (node.root / "store" / "cdn" / "journal").rglob("*.json"):
        entry.unlink()
    node.lose_the_database()
    done = recovered(node, good, monkeypatch=monkeypatch)
    assert done is not None and f"(pass {seq}) and 0 journal entries" in done
    assert [(r["stream"], r["stamp"], r["seq"]) for r in node.table("interval")] == rows


def test_a_long_recovery_says_that_it_goes_on(
    node: Node, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    node.publish(0)
    node.publish(1)
    node.lose_the_database()
    monkeypatch.setattr(recovery, "SAY_EVERY", 0.0)
    assert recovered(node, monkeypatch=monkeypatch) is not None
    said = capsys.readouterr().err.splitlines()
    assert said == ["recovery: 1 journal entries read", "recovery: 2 journal entries read"]
