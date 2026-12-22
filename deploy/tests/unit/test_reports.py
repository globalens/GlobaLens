"""Offline conditional-report, scope, timer and independent accounting regressions."""

import base64
import hashlib
import hmac
import io
import json
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from botocore.exceptions import ClientError, EndpointConnectionError  # pyright: ignore[reportMissingTypeStubs]

from apps.jobs.cost.report import build_report
from apps.jobs.reports import delivery
from apps.jobs.reports.contract import encoded
from apps.jobs.reports.guard import Source

ROOT = Path(__file__).resolve().parents[3]
NOW = datetime(2026, 11, 28, tzinfo=UTC)
SOURCE = Source(0, 4, "live/dt=2026-11-28/manifest/" + "a" * 32 + ".json")
NEXT = Source(0, 5, SOURCE.manifest.replace("a" * 32, "b" * 32))


def candidate(
    *, day: int = 0, source: Source = SOURCE, evidence: object = None
) -> delivery.Candidate:
    when = NOW + timedelta(days=day)
    return delivery.Candidate(source, when, build_report(evidence or {}, [], when.date()))


def allow(source: Source) -> Source:
    return source


class Origin:
    def __init__(self) -> None:
        self.objects: dict[str, dict[str, Any]] = {}
        self.fail_ack = False
        self.rival: delivery.Candidate | None = None
        self.puts = 0

    def get_object(self, *, Bucket: str, Key: str) -> dict[str, Any]:
        assert Bucket == "globalens-cdn"
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
        result = self.objects[Key]
        return result | {"Body": io.BytesIO(result["Body"])}

    def put_object(self, *, Key: str, Body: bytes, Metadata: dict[str, str], **fields: Any) -> None:
        assert fields["Bucket"] == "globalens-cdn" and Key in ("cost.json", "stats.json")
        self.puts += 1
        if self.rival:
            rival, self.rival = self.rival, None
            delivery.deliver("cost", rival, self, allow)
        if self.objects.get(Key, {}).get("ETag") != fields.get("IfMatch") or (
            Key not in self.objects and fields.get("IfNoneMatch") != "*"
        ):
            raise ClientError(
                {
                    "Error": {"Code": "PreconditionFailed"},
                    "ResponseMetadata": {"HTTPStatusCode": 412},
                },
                "PutObject",
            )
        self.objects[Key] = {
            "ETag": '"' + hashlib.sha256(Body).hexdigest() + '"',
            "Body": Body,
            "Metadata": Metadata,
        }
        if self.fail_ack:
            self.fail_ack = False
            raise EndpointConnectionError(endpoint_url="https://fixture.invalid")


def test_conditional_writes_resolve_lost_ack_and_out_of_order_race() -> None:
    client = Origin()
    first, second = candidate(), candidate(day=1, source=NEXT)
    client.fail_ack = True
    delivery.deliver("cost", first, client, allow)
    assert client.puts == 1
    client.rival = candidate(day=2, source=NEXT)
    delivery.deliver("cost", second, client, allow)
    assert json.loads(client.objects["cost.json"]["Body"])["ledger_through"] == "2026-11-30"
    assert client.puts == 3
    delivery.deliver("cost", first, client, allow)
    assert client.puts == 3


def test_preserve_independent_cost_evidence_and_allow_month_rollover() -> None:
    client = Origin()
    evidence = {
        "through": "2026-11-27",
        "currency": "USD",
        "charges_cents": {"node": 500},
        "usage": {"class_a": 7},
    }
    first = candidate(evidence=evidence)
    delivery.deliver("cost", first, client, allow)
    next_input = {"through": "2026-11-28", "currency": "USD", "charges_cents": {"node": 501}}
    partial = candidate(day=1, evidence=next_input)
    delivery.deliver("cost", partial, client, allow)
    current = json.loads(client.objects["cost.json"]["Body"])
    assert current["through"] == "2026-11-27" and current["charges_cents"]["node"] == 500
    assert current["ledger_through"] == "2026-11-29" and current["usage"]["class_a"] == 7
    revised = candidate(
        day=2,
        evidence={"through": "2026-11-27", "currency": "USD", "charges_cents": {"domain": 125}},
    )
    delivery.deliver("cost", revised, client, allow)
    current = json.loads(client.objects["cost.json"]["Body"])
    assert (
        current["charges_cents"] == {"node": 500, "domain": 125, "r2": None}
        and current["usage"]["class_a"] == 7
    )
    delivery.deliver("cost", candidate(day=3), client, allow)
    current = json.loads(client.objects["cost.json"]["Body"])
    assert current["month"] == "2026-12" and current["through"] is None


def test_eligibility_rechecked_after_read_and_before_put() -> None:
    first, client = candidate(), Origin()
    calls: list[Source] = []

    def check(source: Source) -> Source:
        calls.append(source)
        if len(calls) == 2:
            raise ValueError("drill")
        return NEXT

    with pytest.raises(ValueError, match="drill"):
        delivery.deliver("cost", first, client, check)
    assert not client.puts and calls == [SOURCE, SOURCE]


def test_conflicting_generation_and_missing_or_bad_public_metadata_stop() -> None:
    client = Origin()
    first = candidate()
    delivery.deliver("cost", first, client, allow)
    other = candidate(
        evidence={"through": "2026-11-27", "currency": "USD", "charges_cents": {"node": 10}}
    )
    with pytest.raises(ValueError, match="conflicting"):
        delivery.deliver("cost", other, client, allow)
    client.objects["cost.json"]["Body"] = b"{}"
    with pytest.raises(ValueError, match="unverified"):
        delivery.deliver("cost", candidate(day=1), client, allow)
    assert client.puts == 1


def test_stats_projection_rejects_unknown_data_and_invalid_counts_without_affecting_cost() -> None:
    client = Origin()
    body = json.loads((ROOT / "tests/fixtures/stats/operations.json").read_bytes())
    envelope = {"body": body, "generated_at": body["generated_at"], "source": SOURCE.__dict__}
    stats = delivery.Candidate.parse("stats", envelope)
    delivery.deliver("stats", stats, client, allow)
    delivery.deliver("cost", candidate(), client, allow)
    before = dict(client.objects)
    body["streams"]["english"]["source_text"] = "synthetic"
    with pytest.raises(ValueError, match="unexpected"):
        delivery.Candidate.parse("stats", envelope)
    del body["streams"]["english"]["source_text"]
    body["streams"]["english"]["observed_lag_n"] = 12
    with pytest.raises(ValueError, match="inconsistent"):
        delivery.Candidate.parse("stats", envelope)
    body["streams"]["english"]["observed_lag_n"] = 2
    body["set_aside"]["reason"] = "synthetic"
    with pytest.raises(ValueError, match="unexpected"):
        delivery.Candidate.parse("stats", envelope)
    body["set_aside"] = {"now": -1, "repaired_7d": 0}
    with pytest.raises(ValueError, match="invalid count"):
        delivery.Candidate.parse("stats", envelope)
    del body["set_aside"]  # a report from before damaged files were set aside
    delivery.Candidate.parse("stats", envelope)
    assert client.objects == before


def test_temporary_credentials_sign_with_session_token_and_have_no_parent_fallback(
    tmp_path: Path,
) -> None:
    secret = tmp_path / "session"
    secret.write_bytes(
        encoded(
            {
                "accessKeyId": "report",
                "secretAccessKey": "synthetic",
                "sessionToken": "synthetic-session",
            }
        )
    )
    client = delivery.temporary_client("0" * 32, secret)

    class Signed(Exception):
        pass

    def capture(request: Any, **_: Any) -> None:
        assert request.headers["X-Amz-Security-Token"] == b"synthetic-session"
        auth = request.headers["Authorization"]
        assert b"Credential=report/" in auth and b"x-amz-security-token" in auth
        assert request.url.endswith("/globalens-cdn/cost.json")
        raise Signed

    client.meta.events.register("before-send.s3.PutObject", capture)
    with pytest.raises(Signed):
        client.put_object(Bucket="globalens-cdn", Key="cost.json", Body=b"{}", IfNoneMatch="*")
    secret.write_bytes(encoded({"accessKeyId": "report", "secretAccessKey": "synthetic"}))
    with pytest.raises(ValueError):
        delivery.temporary_client("0" * 32, secret)


def test_host_runs_other_roles_when_one_generation_fails(tmp_path: Path) -> None:
    docker = tmp_path / "docker"
    docker.write_text(
        '#!/bin/sh\nprintf "%s\\n" "$*" >> "$RUNTIME_DIRECTORY/calls"\n'
        'case "$*" in *"generate stats") exit 1;; *"generate cost") printf ok;;'
        ' *"deliver cost") test "$(cat)" = ok;; esac\n'
    )
    docker.chmod(0o700)
    run = subprocess.run(
        [str(ROOT / "deploy/systemd/run-reports.sh")],
        env={"PATH": str(tmp_path) + ":/usr/bin:/bin", "RUNTIME_DIRECTORY": str(tmp_path)},
        check=False,
    )
    assert run.returncode == 1
    calls = (tmp_path / "calls").read_text().splitlines()
    assert [x.split("report-")[-1] for x in calls] == [
        "generate generate stats",
        "generate generate cost",
        "deliver deliver cost",
        "observe observe",
    ]


def test_the_report_session_opens_two_objects_for_an_hour_and_nothing_else(tmp_path: Path) -> None:
    """Checked against the format Cloudflare documents, and read back by the sender's client."""
    account, folder = "0" * 32, tmp_path / "secrets"
    folder.mkdir()
    (tmp_path / "node.env").write_text(f"# a comment\nGL_NODE=paid\nGL_R2_ACCOUNT_ID={account}\n")
    (folder / "r2_cdn_access_key_id").write_text("parent")
    (folder / "r2_cdn_secret_access_key").write_text("synthetic-parent-secret")
    program = ROOT / "deploy/systemd/report-session.py"
    for _ in range(2):  # the second run replaces a read-only file
        subprocess.run([sys.executable, "-I", program, tmp_path], check=True)

    made = json.loads((folder / "report_session").read_text())
    token = base64.b64decode(made["sessionToken"]).decode().removeprefix("jwt/")
    text, _, signature = token.rpartition(".")
    expected = hmac.new(b"synthetic-parent-secret", text.encode(), hashlib.sha256).digest()
    assert base64.urlsafe_b64decode(signature + "=") == expected
    header, claims = (json.loads(base64.urlsafe_b64decode(x + "==")) for x in text.split("."))
    assert header == {"alg": "HS256", "typ": "JWT"}
    assert claims.pop("exp") - claims.pop("iat") == 3600
    assert claims == {
        "bucket": "globalens-cdn",
        "actions": ["GetObject", "PutObject"],
        "paths": {"prefixPaths": [], "objectPaths": ["cost.json", "stats.json"]},
        "sub": account,
        "iss": "parent",
        "aud": f"{account}.r2.cloudflarestorage.com",
    }
    assert made["accessKeyId"] == "parent"
    assert made["secretAccessKey"] == hashlib.sha256(token.encode()).hexdigest()
    delivery.temporary_client(account, folder / "report_session")
    unit = (ROOT / "deploy/systemd/globalens-reports.service").read_text()
    assert (
        "ExecStartPre=/usr/bin/python3 -I -B /opt/globalens/deploy/systemd/report-session.py"
        in unit
    )


def test_auth_error_is_distinct_from_missing_and_each_role_has_only_its_own_secrets() -> None:
    import yaml

    class Denied(Origin):
        def get_object(self, *, Bucket: str, Key: str) -> dict[str, Any]:
            raise ClientError({"Error": {"Code": "AccessDenied"}}, "GetObject")

    client = Denied()
    with pytest.raises(ClientError):
        delivery.deliver("stats", candidate(), client, allow)
    assert client.puts == 0
    spec = yaml.safe_load((ROOT / "deploy/compose/node-paid/reports.yaml").read_text())["services"]
    assert set(spec["report-generate"]["secrets"]) == {"readonly_password"}
    assert set(spec["report-deliver"]["secrets"]) == {"readonly_password", "report_session"}
    assert set(spec["report-observe"]["secrets"]) == {"readonly_password", "r2_analytics_token"}
    for service in spec.values():
        assert service["profiles"] == ["reports"] and service["restart"] == "no"
        assert service["read_only"] and service["cap_drop"] == ["ALL"]
        assert service["mem_limit"] == "192m" and service["memswap_limit"] == "192m"
        assert "/var/run/docker.sock" not in str(service)
        assert service["environment"]["GL_PROD_LOCK"] == "/etc/globalens/deploy/prod.lock"
        assert "../..:/etc/globalens/deploy:ro" in service["volumes"]


def test_stats_delivery_reads_old_reports_and_preserves_full_grid_counts() -> None:
    body = json.loads((ROOT / "tests/fixtures/stats/operations.json").read_text())
    for stream in body["streams"].values():
        stream.pop("ledger_30m", None)
    old = delivery.Candidate(SOURCE, NOW, body)
    client = Origin()
    delivery.deliver(
        "stats", delivery.Candidate.parse("stats", json.loads(old.envelope())), client, allow
    )

    new_body = json.loads(encoded(body))
    new_body["generated_at"] = "2026-11-29T00:00:00Z"
    # One on-time English publication overlaps a known gap excluded by the older metric.
    new_body["streams"]["english"]["ledger_30m"] = 2
    new_body["streams"]["translated"]["ledger_30m"] = 0
    queued = delivery.Candidate(NEXT, NOW + timedelta(days=1), new_body)
    upgraded = delivery.Candidate.parse("stats", json.loads(queued.envelope()))
    delivery.deliver("stats", upgraded, client, allow)
    delivery.deliver("stats", upgraded, client, allow)
    assert client.puts == 2 and json.loads(client.objects["stats.json"]["Body"]) == new_body


@pytest.mark.parametrize(
    "changes",
    [
        {"english": {"ledger_30m": 1}},
        {"english": {"ledger_30m": 3}, "translated": {"ledger_30m": 0}},
        {"english": {"ledger_30m": -1}, "translated": {"ledger_30m": 0}},
        {"english": {"ledger_30m": True}, "translated": {"ledger_30m": 0}},
        {"english": {"ledger_30m": 1, "extra": "private"}, "translated": {"ledger_30m": 0}},
    ],
)
def test_stats_delivery_rejects_inconsistent_full_grid_counts(
    changes: dict[str, dict[str, Any]],
) -> None:
    body = json.loads((ROOT / "tests/fixtures/stats/operations.json").read_text())
    for name, stream in body["streams"].items():
        stream.pop("ledger_30m", None)
        stream.update(changes.get(name, {}))
    with pytest.raises(ValueError):
        delivery.Candidate.parse(
            "stats", json.loads(delivery.Candidate(SOURCE, NOW, body).envelope())
        )
