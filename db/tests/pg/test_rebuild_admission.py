"""The dedicated P1 source database closes ordinary writer admission across coordinator loss."""

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from time import monotonic, sleep
from typing import Any, LiteralString
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg import sql

from db.rebuild.admission import (
    AdmissionError,
    Decision,
    SourceCut,
    close_admission,
    identify_source,
    reopen_after_abort,
    require_drained,
)
from db.tests.pg.test_0001_ingest import Database, Server, disposable_server, new_database
from db.tests.pg.test_0001_ingest import server as server
from db.tests.pg.test_rebuild import command
from db.tests.pg.test_rebuild import scripts as scripts


def connection(db: Database, role: str, name: str = "") -> psycopg.Connection[tuple[Any, ...]]:
    return psycopg.connect(
        host="127.0.0.1", port=db.server.port, dbname=name or db.name, user=role, autocommit=True
    )


def test_source_cut_survives_disconnect_and_preserves_export_and_separate_restore(
    server: Server, scripts: str
) -> None:
    source, target = new_database(server), new_database(server)
    source.up()
    target.up()
    operation = uuid4()
    with connection(source, "worker") as old, connection(source, "migrator", "postgres") as control:
        cut = identify_source(control, source.name, operation, "a" * 64)
        prior = cut.prior_access()
        assert json.loads(prior) == {
            "v": 1,
            "grantor": "migrator",
            "connect": ["PUBLIC", "migrator"],
            "grant_option": False,
            "database": source.name,
            "database_oid": cut.database_oid,
            "cluster": cut.cluster,
        }
        assert hashlib.sha256(prior).hexdigest() == cut.prior_access_sha256
        decision: Decision | None = Decision(cut, "held")

        def read(_: SourceCut) -> Decision | None:
            return decision

        close_admission(control, cut, read)
        old.execute(
            "insert into ingest.interval (stream, stamp, url, listed_at) "
            "values ('translated','2030-01-01','https://example.invalid/synthetic.zip',now())"
        )
        with (
            connection(source, "readonly") as reader,
            pytest.raises(AdmissionError, match="sessions"),
        ):
            require_drained(control, reader, cut, read)
    # A new coordinator has no lock or connection from the previous one.
    with (
        connection(source, "migrator", "postgres") as control,
        connection(source, "readonly") as reader,
    ):
        close_admission(control, cut, read)
        require_drained(control, reader, cut, read)
        for role in ("migrator", "worker"):
            with pytest.raises(psycopg.OperationalError, match="permission denied for database"):
                connection(source, role)
        assert reader.execute("select count(*) from ingest.interval").fetchone() == (1,)
        with (
            connection(target, "readonly") as other_reader,
            pytest.raises(AdmissionError, match="reader"),
        ):
            require_drained(control, other_reader, cut, read)
        with connection(target, "worker") as worker:
            assert worker.execute("select count(*) from ingest.interval").fetchone() == (0,)
        folder = "/tmp/admission-" + uuid4().hex
        exported = command(server, source, "sh", f"{scripts}/export.sh", folder)
        assert exported.returncode == 0, exported.stderr
        path = str(Path(folder) / exported.stdout.strip())
        restored = command(server, target, "sh", f"{scripts}/restore.sh", path, "--empty")
        assert restored.returncode == 0, restored.stderr
        assert target.column("select count(*) from ingest.interval") == [1]

        for rejected in (
            None,
            Decision(cut, "held"),
            Decision(replace(cut, operation=uuid4()), "aborted"),
            Decision(replace(cut, source_generation="c" * 64), "aborted"),
        ):
            decision = rejected
            with pytest.raises(AdmissionError, match="abort"):
                reopen_after_abort(control, cut, read)
        decision = Decision(cut, "held")
        require_drained(control, reader, cut, read)
        decision = Decision(cut, "aborted")
        reopen_after_abort(control, cut, read)
        reopen_after_abort(control, cut, read)
        for role in ("worker", "migrator"):
            connection(source, role).close()
        with pytest.raises(AdmissionError, match="hold"):
            close_admission(control, cut, read)


def test_refuses_wrong_source_unauthorized_connection_and_unexpected_grants(server: Server) -> None:
    db = new_database(server)
    db.up()
    with connection(db, "migrator", "postgres") as control:
        cut = identify_source(control, db.name, UUID(int=1), "a" * 64)

        def read(_: SourceCut) -> Decision:
            return Decision(cut, "held")

        for wrong in (replace(cut, database_oid=cut.database_oid + 1), replace(cut, cluster="0")):
            with pytest.raises(AdmissionError):
                close_admission(control, wrong, read)
        with connection(db, "migrator") as target_connection, pytest.raises(AdmissionError):
            close_admission(target_connection, cut, read)
        with connection(db, "migrator", "postgres") as stale, pytest.raises(AdmissionError):
            stale.execute("set default_transaction_isolation='repeatable read'")
            close_admission(stale, cut, read)
        with connection(db, "postgres", "postgres") as admin, pytest.raises(AdmissionError):
            close_admission(admin, cut, read)
        control.execute(
            sql.SQL("grant connect on database {} to worker").format(sql.Identifier(db.name))
        )
        with pytest.raises(AdmissionError, match="grants"):
            close_admission(control, cut, read)
        control.execute(
            sql.SQL("revoke connect on database {} from worker").format(sql.Identifier(db.name))
        )
        close_admission(control, cut, read)
        with pytest.raises(AdmissionError):
            close_admission(control, replace(cut, operation=uuid4()), read)
        with pytest.raises(AdmissionError):
            reopen_after_abort(control, replace(cut, operation=uuid4()), lambda _: None)
        with connection(db, "readonly") as reader:
            require_drained(control, reader, cut, read)


@pytest.mark.parametrize(
    "drift",
    [
        "do $$ begin execute format('grant create on database %I to readonly', "
        "current_database()); end $$",
        "grant update(url) on ingest.interval to readonly",
        "alter table ingest.known_gap owner to readonly; "
        "revoke all on ingest.known_gap from readonly; "
        "grant select on ingest.known_gap to readonly",
        "alter schema prov owner to readonly; revoke create on schema prov from readonly",
        "create view public.interval_urls as select url from ingest.interval; "
        "grant update on public.interval_urls to readonly",
        "create function public.constant_value() returns int language sql security definer "
        "as 'select 1'",
    ],
    ids=[
        "database-create",
        "column-privilege",
        "table-owner",
        "schema-owner",
        "view-privilege",
        "definer-routine",
    ],
)
def test_source_reader_with_unexpected_authority_cannot_certify_drain(
    server: Server, drift: str
) -> None:
    db = new_database(server)
    db.up()
    db.execute(drift)
    with connection(db, "migrator", "postgres") as ctl, connection(db, "readonly") as reader:
        cut = identify_source(ctl, db.name, uuid4(), "b" * 64)

        def read(_: SourceCut) -> Decision:
            return Decision(cut, "held")

        close_admission(ctl, cut, read)
        with pytest.raises(AdmissionError, match="reader"):
            require_drained(ctl, reader, cut, read)


@pytest.mark.parametrize(
    ("change", "undo"),
    [
        ("create role admission_extra login superuser", "drop role admission_extra"),
        ("grant migrator to worker", "revoke migrator from worker"),
        ("alter role worker createrole", "alter role worker nocreaterole"),
    ],
    ids=["extra-superuser", "owner-role-membership", "worker-role-admin"],
)
def test_catalog_drift_blocks_identification_and_rolls_back_close(
    server: Server, change: LiteralString, undo: LiteralString
) -> None:
    db = new_database(server)
    db.up()
    with connection(db, "migrator", "postgres") as control, connection(db, "postgres") as lab:
        cut = identify_source(control, db.name, uuid4(), "d" * 64)
        lab.execute(change)
        try:
            with pytest.raises(AdmissionError, match="role membership"):
                identify_source(control, db.name, cut.operation, cut.source_generation)
            with pytest.raises(AdmissionError, match="role membership"):
                close_admission(control, cut, lambda _: Decision(cut, "held"))
            connection(db, "worker").close()
            with pytest.raises(AdmissionError, match="role membership"):
                reopen_after_abort(control, cut, lambda _: Decision(cut, "aborted"))
        finally:
            lab.execute(undo)


def test_interrupted_hold_reader_does_not_change_access(server: Server) -> None:
    db = new_database(server)
    db.up()
    with connection(db, "migrator", "postgres") as ctl:
        cut = identify_source(ctl, db.name, uuid4(), "b" * 64)

        def unavailable(_: SourceCut) -> Decision:
            raise TimeoutError("private hold unavailable")

        with pytest.raises(TimeoutError):
            close_admission(ctl, cut, unavailable)
        connection(db, "worker").close()
        held = Decision(cut, "held")
        close_admission(ctl, cut, lambda _: held)
        with pytest.raises(TimeoutError):
            reopen_after_abort(ctl, cut, unavailable)
        with pytest.raises(psycopg.OperationalError, match="permission denied for database"):
            connection(db, "worker")


def test_already_admitted_backend_in_startup_cannot_hide_from_drain(server: Server) -> None:
    db = new_database(server)
    db.up()
    with (
        connection(db, "migrator", "postgres") as control,
        connection(db, "readonly") as reader,
        connection(db, "postgres", "postgres") as lab,
        ThreadPoolExecutor(1) as pool,
    ):
        for c in (control, reader, lab):
            c.execute("set statement_timeout=3000")
        cut = identify_source(control, db.name, uuid4(), "c" * 64)

        def read(_: SourceCut) -> Decision:
            return Decision(cut, "held")

        # The PG18 startup transaction reads role settings after checking CONNECT and before
        # filling the session identity in pg_stat_activity. Hold that point in this test cluster.
        with lab.transaction():
            lab.execute("lock table pg_db_role_setting in access exclusive mode")
            starting = pool.submit(connection, db, "worker")
            deadline = monotonic() + 8
            while control.execute(
                "select exists(select from pg_locks where locktype='relation' and "
                "relation='pg_db_role_setting'::regclass and not granted)"
            ).fetchone() != (True,):
                assert monotonic() < deadline, "worker failed to reach the startup checkpoint"
                sleep(0.01)
            assert control.execute(
                "select count(*) from pg_stat_activity where datid=%s and usename='worker'",
                (cut.database_oid,),
            ).fetchone() == (0,)
            # Commit the same source ACL using native statements in this fault injection. The
            # normal closing operation also verifies pg_roles, which reads our locked catalog.
            source = sql.Identifier(db.name)
            with control.transaction():
                control.execute(sql.SQL("grant connect on database {} to readonly").format(source))
                control.execute(
                    sql.SQL("revoke connect on database {} from public, migrator").format(source)
                )
            with pytest.raises(AdmissionError, match="starting"):
                require_drained(control, reader, cut, read)
        with starting.result(timeout=8), pytest.raises(AdmissionError, match="sessions"):
            require_drained(control, reader, cut, read)
        require_drained(control, reader, cut, read)


def test_disconnected_prepared_writer_must_reach_a_terminal_state() -> None:
    # The ordinary node image disables two-phase commit. Enable it just on this test's server.
    with disposable_server("postgres", "-c", "max_prepared_transactions=2") as postgres:
        db = new_database(postgres)
        db.up()
        with (
            connection(db, "migrator", "postgres") as control,
            connection(db, "readonly") as reader,
        ):
            cut = identify_source(control, db.name, uuid4(), "e" * 64)

            def read(_: SourceCut) -> Decision:
                return Decision(cut, "held")

            with connection(db, "worker") as writer:
                writer.execute("begin")
                writer.execute(
                    "insert into ingest.interval(stream,stamp,url,listed_at) values "
                    "('english','2030-01-01','https://example.invalid/prepared.zip',now())"
                )
                writer.execute("prepare transaction 'synthetic_pending_interval'")

            close_admission(control, cut, read)
            with pytest.raises(AdmissionError, match="prepared transactions"):
                require_drained(control, reader, cut, read)
            assert reader.execute("select count(*) from ingest.interval").fetchone() == (0,)
            with connection(db, "postgres") as lab:
                lab.execute("commit prepared 'synthetic_pending_interval'")
            require_drained(control, reader, cut, read)
            assert reader.execute("select count(*) from ingest.interval").fetchone() == (1,)
