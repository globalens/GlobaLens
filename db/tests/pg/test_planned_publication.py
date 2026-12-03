"""Planned source cuts must agree with the origin even after ordinary writers drain."""

import json
from typing import Any
from uuid import uuid4

import pytest
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]

from db.rebuild.admission import (
    AdmissionError,
    Decision,
    SourceCut,
    close_admission,
    identify_source,
)
from db.rebuild.checkpoint import capture_planned_pointer
from db.tests.checkpoint_bucket import Bucket, failure
from db.tests.pg.test_0001_ingest import Server, new_database
from db.tests.pg.test_0001_ingest import server as server
from db.tests.pg.test_rebuild_admission import connection

MANIFEST = "live/dt=2030-01-01/manifest/" + "b" * 32 + ".json"


def pointer(seq: int, manifest: str = MANIFEST) -> bytes:
    return json.dumps(
        {
            "v": 1,
            "seq": seq,
            "written_at": "2030-01-01T00:00:00Z",
            "streams": {"english": None, "translated": None},
            "manifest": manifest,
        }
    ).encode()


@pytest.mark.parametrize(
    ("finished", "unresolved", "public", "matches"),
    [
        (False, None, None, True),  # genuinely empty catalog and origin
        (False, None, 5, False),  # origin exists without a reservation
        (False, 6, None, False),  # pending first publication may still create the pointer
        (True, None, None, False),  # an existing publication went missing
        (True, 4, 5, True),  # an old burned reservation sits below the retained tip
        (True, None, 4, False),  # stale origin
        (True, None, 6, False),  # advanced origin
        (True, 6, 5, False),  # delayed request for seq 6 may yet be received
        (True, 6, 6, False),  # delayed request already arrived, without a finished pass
    ],
)
def test_frozen_source_and_independent_origin(
    server: Server, finished: bool, unresolved: int | None, public: int | None, matches: bool
) -> None:
    source = new_database(server)
    source.up()
    with connection(source, "worker") as w:
        if finished:
            w.execute(
                "insert into ingest.publish_pass(seq,finished_at,manifest_key) values(5,now(),%s)",
                ("cdn/" + MANIFEST,),
            )
        if unresolved is not None:
            w.execute("insert into ingest.publish_pass(seq) values(%s)", (unresolved,))
    origin = Bucket("globalens-cdn")
    if public is not None:
        origin.objects["now.json"] = pointer(public)
    with (
        connection(source, "migrator", "postgres") as control,
        connection(source, "readonly") as ro,
    ):
        cut = identify_source(control, source.name, uuid4(), "a" * 64)

        def held(given: SourceCut) -> Decision:
            assert given == cut
            return Decision(given, "held")

        with pytest.raises(AdmissionError):
            capture_planned_pointer(control, ro, cut, held, origin)
        close_admission(control, cut, held)
        if not matches:
            with pytest.raises(ValueError, match="publication"):
                capture_planned_pointer(control, ro, cut, held, origin)
            return
        result = capture_planned_pointer(control, ro, cut, held, origin)
        assert result.data == origin.objects.get("now.json")
        if finished:
            origin.objects["now.json"] = pointer(5, MANIFEST.replace("b" * 32, "c" * 32))
            with pytest.raises(ValueError, match="publication"):
                capture_planned_pointer(control, ro, cut, held, origin)
        origin.error = failure("AccessDenied", 403)
        with pytest.raises(ClientError):
            capture_planned_pointer(control, ro, cut, held, origin)


def test_hold_is_rechecked_after_the_origin_read(server: Server) -> None:
    source = new_database(server)
    source.up()
    with (
        connection(source, "migrator", "postgres") as control,
        connection(source, "readonly") as ro,
    ):
        cut = identify_source(control, source.name, uuid4(), "a" * 64)
        active = True

        def decision(given: SourceCut) -> Decision | None:
            return Decision(given, "held") if active else None

        class AbortedDuringRead(Bucket):
            def get_object(self, *, Bucket: str, Key: str) -> dict[str, Any]:
                nonlocal active
                active = False
                return super().get_object(Bucket=Bucket, Key=Key)

        close_admission(control, cut, decision)
        with pytest.raises(AdmissionError, match="hold"):
            capture_planned_pointer(control, ro, cut, decision, AbortedDuringRead("globalens-cdn"))
