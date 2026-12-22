"""The P1 rebuild export against a disposable instance of the node's PG18 image."""

import json
import shutil
import subprocess
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from gdelt import Stream, parse_gkg
from worker import dataplane, lake
from worker.db import connect
from worker.ledger import keys, publish
from worker.store import FolderStore

from db.tests.pg.test_0001_ingest import ROOT, Database, Server, new_database, run
from db.tests.pg.test_0001_ingest import expected_seed as expected_seed
from db.tests.pg.test_0001_ingest import server as server


def command(server: Server, db: Database, *args: str) -> subprocess.CompletedProcess[str]:
    return run(
        [
            "docker",
            "exec",
            "--user",
            "postgres",
            "-e",
            f"PGDATABASE={db.name}",
            server.container,
            *args,
        ]
    )


@pytest.fixture(scope="module")
def scripts(server: Server) -> str:
    folder = "/tmp/rebuild-" + uuid.uuid4().hex
    result = run(["docker", "cp", str(ROOT / "db/rebuild"), f"{server.container}:{folder}"])
    assert result.returncode == 0, result.stderr
    return folder


def rows(db: Database, table: str) -> list[dict[str, object]]:
    return db.query(f"select * from {table} order by 1, 2")


def worker_dsn(db: Database) -> str:
    return f"postgresql://worker@127.0.0.1:{db.server.port}/{db.name}?sslmode=disable"


def publish_synthetic(db: Database, root: Path, stamp: datetime, seq: int) -> bytes:
    token = stamp.strftime("%Y%m%d%H%M%S")
    fields = [""] * 27
    fields[:5] = [token + "-1", token, "1", "example.invalid", "https://example.invalid/a"]
    fields[26] = "<PAGE_TITLE>Local synthetic headline</PAGE_TITLE>"
    parsed = parse_gkg("\t".join(fields).encode() + b"\n")
    assert len(parsed.rows) == 1
    facts, display = lake.build(parsed.rows, parsed.stats)
    facts_key, display_key = keys.lake_keys(Stream.ENGLISH, stamp, facts, display)
    store = FolderStore(root)
    store.put(facts_key, facts)
    store.put(display_key, display)
    with connect(worker_dsn(db)) as conn:
        assert publish.lock(conn)
        conn.execute(
            "insert into ingest.interval (stream, stamp, url, state, listed_at, loaded_at, "
            "parquet_key, rows) values ('english', %s, %s, 'loaded', now(), "
            "now() - interval '30 minutes', %s, 1)",
            (stamp, "https://example.invalid/new.zip", facts_key),
        )
        result = publish.run(conn, store, dataplane.DataPlane(dataplane.lake_reader(store.get)))
        assert result.outcome is publish.Outcome.PUBLISHED and result.seq == seq
    now = store.get(dataplane.NOW_KEY)
    assert now is not None and json.loads(now)["seq"] == seq
    key = "cdn/" + json.loads(now)["manifest"]
    body = store.get(key)
    assert body is not None and dataplane.is_content_key(key, body)
    assert db.column(f"select manifest_key from ingest.publish_pass where seq={seq}") == [key]
    return now


def test_rebuild_replays_state_and_reserved_sequence(
    server: Server, scripts: str, tmp_path: Path, expected_seed: dict[str, list[dict[str, Any]]]
) -> None:
    source = new_database(server)
    source.up()
    source.execute("""
        insert into ingest.interval (stream, stamp, url, state, listed_at, lease_token, lease_until)
          values ('translated','2026-01-02 01:00Z','https://example.invalid/t.zip','fetched',
                  now(),'01234567-89ab-4cde-8012-3456789abcde',now() + interval '5 minutes');
        insert into ingest.known_gap values
          ('english','2026-01-03','2026-01-03',1,'synthetic',now());
        create table public.private_sentinel (private_value text);
        insert into public.private_sentinel values ('synthetic marker excluded from exports');
    """)
    now = datetime.now(UTC)
    stamp = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0)
    object_checkpoint = tmp_path / "surviving-store"
    with connect(worker_dsn(source)) as conn:
        assert [publish.take_seq(conn) for _ in range(4)] == [1, 2, 3, 4]
    visible = publish_synthetic(source, object_checkpoint, stamp - timedelta(minutes=15), 5)
    with connect(worker_dsn(source)) as conn:
        assert publish.take_seq(conn) == 6  # stopped after reserving, before external publication
    exports = f"/tmp/p1-exports-{uuid.uuid4().hex}"
    base = command(server, source, "sh", f"{scripts}/export.sh", exports)
    assert base.returncode == 0, base.stderr
    key = base.stdout.strip()
    path = exports + "/" + key
    assert key.startswith("p1/") and len(Path(key).stem) == 64
    metadata = command(server, source, "stat", "-c", "%a", path, exports)
    assert metadata.stdout.splitlines() == ["600", "700"]
    toc = command(server, source, "pg_restore", "--list", path)
    assert "private_sentinel" not in toc.stdout and "prov source" in toc.stdout

    def retained(data: bytes) -> str:
        dest = f"/tmp/p1-pointer-{uuid.uuid4().hex}.json"
        copied = run(
            ["docker", "exec", "-i", "--user", "postgres", server.container, "tee", dest],
            stdin=data.decode(),
        )
        assert copied.returncode == 0
        return dest

    pointer = retained(visible)
    wrong = json.loads(visible)
    wrong["manifest"] = str(Path(wrong["manifest"]).with_name("0" * 32 + ".json"))
    mismatched = retained(json.dumps(wrong).encode())
    for attempt in range(2):
        target = new_database(server)
        target.up()
        for invalid in ("--empty", mismatched):
            stale = command(server, target, "sh", f"{scripts}/restore.sh", path, invalid)
            assert stale.returncode != 0 and "retained pointer" in stale.stderr
            assert rows(target, "ingest.publish_pass") == []
        restored = command(server, target, "sh", f"{scripts}/restore.sh", path, str(pointer))
        assert restored.returncode == 0, restored.stderr
        for table in ("ingest.interval", "ingest.known_gap", "ingest.publish_pass", "prov.source"):
            assert rows(target, table) == rows(source, table)
        assert target.column("select version from public.schema_migrations order by version") == [
            "0001",
            "0002",
            "0003",
        ]
        assert target.column("select to_regclass('public.private_sentinel')") == [None]
        assert sorted(rows(target, "prov.source"), key=lambda r: str(r["source_id"])) == sorted(
            expected_seed["prov.source"], key=lambda r: str(r["source_id"])
        )
        restored_gaps = target.query(
            "select stream, first_stamp, last_stamp, intervals, reason from ingest.known_gap"
        )
        assert all(gap in restored_gaps for gap in expected_seed["ingest.known_gap"])
        # Each rehearsal starts from the same surviving immutable objects and independent pointer.
        store = tmp_path / f"resumed-{attempt}"
        shutil.copytree(object_checkpoint, store)
        assert FolderStore(store).get(dataplane.NOW_KEY) == visible
        publish_synthetic(target, store, stamp, 7)
        retry = command(server, target, "sh", f"{scripts}/restore.sh", path, str(pointer))
        assert retry.returncode != 0 and "empty" in retry.stderr
        assert target.column("select max(seq) from ingest.publish_pass") == [7]


def test_incomplete_and_mismatched_backups_leave_seeded_target_intact(
    server: Server, scripts: str
) -> None:
    source = new_database(server)
    source.up()
    target = new_database(server)
    target.up()
    exports = f"/tmp/p1-exports-{uuid.uuid4().hex}"
    backup = command(server, source, "sh", f"{scripts}/export.sh", exports)
    assert backup.returncode == 0, backup.stderr
    path = exports + "/" + backup.stdout.strip()
    empty = command(server, target, "sh", f"{scripts}/restore.sh", path, "--empty")
    assert empty.returncode == 0, empty.stderr
    seeds = rows(target, "prov.source"), rows(target, "ingest.known_gap")

    def rejected(archive: str, reason: str, pointer: str = "--empty") -> None:
        result = command(server, target, "sh", f"{scripts}/restore.sh", archive, pointer)
        assert result.returncode != 0 and reason in result.stderr.lower(), result.stderr
        assert (rows(target, "prov.source"), rows(target, "ingest.known_gap")) == seeds
        assert target.column("select count(*) from ingest.publish_pass") == [0]

    # Keep the real PG header, truncate its data, then address the shortened file honestly.
    # A matching outer digest alone cannot make pg_restore accept an incomplete archive.
    truncated = command(
        server,
        source,
        "sh",
        "-ec",
        'file="$1.partial"; size=$(wc -c < "$1"); head -c "$((size * 3 / 4))" "$1" > "$file"; '
        'digest=$(sha256sum < "$file" | cut -d " " -f 1); dest="${1%/*}/$digest.dump"; '
        'mv "$file" "$dest"; printf "%s" "$dest"',
        "sh",
        path,
    )
    assert truncated.returncode == 0
    bad = truncated.stdout
    rejected(bad, "archive")
    assert command(server, source, "sh", "-c", 'printf corrupt >> "$1"', "sh", bad).returncode == 0
    rejected(bad, "digest")
    subset = command(
        server,
        source,
        "sh",
        "-ec",
        'file="$1.subset"; pg_dump -U readonly -Fc -a -t prov.source -f "$file"; '
        'digest=$(sha256sum < "$file" | cut -d " " -f 1); dest="${1%/*}/$digest.dump"; '
        'mv "$file" "$dest"; printf "%s" "$dest"',
        "sh",
        path,
    )
    assert subset.returncode == 0
    rejected(subset.stdout, "inventory")
    target.execute(
        "insert into ingest.known_gap values "
        "('english','2026-01-09','2026-01-09',1,'synthetic target-only gap',now())"
    )
    seeds = rows(target, "prov.source"), rows(target, "ingest.known_gap")
    rejected(path, "gaps")
    source.execute("update prov.source set nc = not nc")
    other = command(server, source, "sh", f"{scripts}/export.sh", exports)
    assert other.returncode == 0
    rejected(exports + "/" + other.stdout.strip(), "provenance")
    target.execute("alter table ingest.interval add column altered_shape int")
    rejected(path, "schema")
    source.execute("create table ingest.additional_scope (marker text)")
    fresh_root = exports + "-new"
    out_of_scope = command(server, source, "sh", f"{scripts}/export.sh", fresh_root)
    assert out_of_scope.returncode != 0 and "unexpected P1 schema" in out_of_scope.stderr
    assert command(server, source, "ls", "-A", fresh_root).stdout == ""


def copy_export(source: Database, scripts: str, tmp_path: Path) -> str:
    server = source.server
    remote_dir = f"/tmp/export-{uuid.uuid4().hex}"
    result = command(server, source, "sh", f"{scripts}/export.sh", remote_dir)
    assert result.returncode == 0
    key = result.stdout.strip()
    archive = tmp_path / key
    archive.parent.mkdir(parents=True, exist_ok=True)
    assert (
        run(["docker", "cp", f"{server.container}:{remote_dir}/{key}", str(archive)]).returncode
        == 0
    )
    return key


def restore_local(db: Database, scripts: str, dump: Path, pointer: Path | None) -> int:
    server = db.server
    key = "/".join(dump.parts[-3:])
    # Docker cp preserves private file modes. Set the owner to the container's postgres user.
    root = f"/tmp/restore-{uuid.uuid4().hex}"
    assert command(server, db, "mkdir", "-m", "700", root).returncode == 0
    target = f"{root}/{key}"
    assert command(server, db, "mkdir", "-p", str(Path(target).parent)).returncode == 0
    pointer_arg = "--empty"
    paths = [(dump, target)]
    if pointer is not None:
        pointer_arg = f"{root}/now.json"
        paths.append((pointer, pointer_arg))
    for local, remote in paths:
        assert run(["docker", "cp", str(local), f"{server.container}:{remote}"]).returncode == 0
        assert (
            run(
                ["docker", "exec", "--user", "0", server.container, "chown", "postgres", remote]
            ).returncode
            == 0
        )
    return command(server, db, "sh", f"{scripts}/restore.sh", target, pointer_arg).returncode


def test_remote_checkpoint_requires_matching_finished_publication(
    server: Server, scripts: str, tmp_path: Path
) -> None:
    """Preflight and recover a PG18 dump and publication through the private checkpoint."""
    from db.rebuild.checkpoint import capture_pointer, restore_inputs, store_checkpoint
    from db.tests.checkpoint_bucket import Bucket

    cdn, exports = Bucket("globalens-cdn"), Bucket("globalens-exports")
    source = new_database(server)
    source.up()
    now = datetime.now(UTC)
    stamp = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0)
    with connect(worker_dsn(source)) as conn:
        for _ in range(4):
            publish.take_seq(conn)
    store = tmp_path / "plane"
    visible = publish_synthetic(source, store, stamp - timedelta(minutes=15), 5)
    with connect(worker_dsn(source)) as conn:
        assert publish.take_seq(conn) == 6
    # Quiesced before separately observing the origin and taking the PostgreSQL snapshot.
    cdn.objects["now.json"] = visible
    retained = capture_pointer(cdn)
    key = copy_export(source, scripts, tmp_path)
    archive = tmp_path / key

    def preflight(dump: Path, pointer: Path | None) -> int:
        disposable = new_database(server)
        disposable.up()
        return restore_local(disposable, scripts, dump, pointer)

    # #44's restore rejects an externally exposed pointer for the unfinished reservation.
    cdn.objects["now.json"] = json.dumps(json.loads(visible) | {"seq": 6}).encode()
    with pytest.raises(ValueError, match="preflight"):
        store_checkpoint(exports, cdn, tmp_path, tmp_path, key, capture_pointer(cdn), preflight)
    assert set(exports.objects) == {key}
    cdn.objects["now.json"] = visible
    receipt = store_checkpoint(exports, cdn, tmp_path, tmp_path, key, retained, preflight)
    target = new_database(server)
    target.up()
    archive.unlink()  # the fresh install has only the verified private remote checkpoint
    with restore_inputs(exports, cdn, tmp_path, receipt) as (dump, pointer):
        assert restore_local(target, scripts, dump, pointer) == 0
    assert target.column("select seq from ingest.publish_pass order by seq") == [1, 2, 3, 4, 5, 6]
    publish_synthetic(target, store, stamp, 7)
