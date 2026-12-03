"""Two authentic PG archives can share one public tip. The protected case selects the guest copy."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from gdelt import Stream
from worker.db import connect
from worker.ledger.fence import Listing, enlist

from db.rebuild.admission import Decision, SourceCut, close_admission, identify_source
from db.rebuild.checkpoint import (
    capture_planned_pointer,
    capture_pointer,
    restore_inputs,
    store_checkpoint,
)
from db.tests.checkpoint_bucket import Bucket
from db.tests.pg.test_0001_ingest import Server, new_database
from db.tests.pg.test_0001_ingest import server as server
from db.tests.pg.test_rebuild import copy_export, publish_synthetic, restore_local, worker_dsn
from db.tests.pg.test_rebuild import scripts as scripts
from db.tests.pg.test_rebuild_admission import connection
from deploy.rebuild.cutover import CutoverEvidence
from deploy.rebuild.guest import planned_guest_restore
from deploy.rebuild.journal import Checkpoint
from deploy.tests.unit.test_guest_restore import approval, records
from deploy.tests.unit.test_rebuild_receipts import CASE


def test_planned_guest_preserves_interval_between_two_verified_archives(
    server: Server, scripts: str, tmp_path: Path
) -> None:
    source = new_database(server)
    source.up()
    cdn, exports = Bucket("globalens-cdn"), Bucket("globalens-exports")
    now = datetime.now(UTC)
    stamp = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0)
    plane = tmp_path / "plane"
    cdn.objects["now.json"] = publish_synthetic(source, plane, stamp - timedelta(minutes=30), 1)

    def preflight(dump: Path, pointer: Path | None) -> int:
        db = new_database(server)
        db.up()
        return restore_local(db, scripts, dump, pointer)

    old = store_checkpoint(
        exports,
        cdn,
        tmp_path,
        tmp_path,
        copy_export(source, scripts, tmp_path),
        capture_pointer(cdn),
        preflight,
    )
    with connect(worker_dsn(source)) as writer:
        assert (
            enlist(
                writer,
                [
                    Listing(
                        Stream.TRANSLATED,
                        stamp - timedelta(minutes=15),
                        "https://example.invalid/listed.zip",
                        80,
                        "a" * 32,
                    )
                ],
            )
            == 1
        )

    with (
        connection(source, "migrator", "postgres") as control,
        connection(source, "readonly") as reader,
    ):
        cut = identify_source(control, source.name, uuid4(), "d" * 64)

        def held(value: SourceCut) -> Decision:
            return Decision(value, "held")

        close_admission(control, cut, held)
        retained = capture_planned_pointer(control, reader, cut, held, cdn)
        current = store_checkpoint(
            exports,
            cdn,
            tmp_path,
            tmp_path,
            copy_export(source, scripts, tmp_path),
            retained,
            preflight,
        )
        assert current != old
        earlier, guest = new_database(server), new_database(server)
        earlier.up()
        guest.up()
        # The historical restore remains legitimate for ordinary archive recovery.
        with restore_inputs(exports, cdn, tmp_path, old) as (dump, pointer):
            assert restore_local(earlier, scripts, dump, pointer) == 0
        approved = approval(tmp_path / "approval")
        storage, authority, _ = records(tmp_path / "journal", Checkpoint(approved, current))
        planned_guest_restore(
            storage,
            CASE,
            CutoverEvidence(authority, release=approved, source_generation=cut.source_generation),
            tmp_path / "approval",
            exports,
            cdn,
            tmp_path,
            lambda dump, pointer: restore_local(guest, scripts, dump, pointer),
        )
        count = "select count(*) from ingest.interval where state='listed'"
        assert earlier.column(count) == [0] and guest.column(count) == [1]
        assert earlier.column("select max(seq) from ingest.publish_pass") == [1]
        assert guest.column("select max(seq) from ingest.publish_pass") == [1]
        with pytest.raises(psycopg.OperationalError):
            connection(source, "worker")
