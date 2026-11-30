"""Offline GraphQL response envelopes for the project R2 usage collector."""

import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

import pytest

from . import r2_analytics as r2
from .report import build_report

NOW = datetime(2030, 3, 3, 10, tzinfo=UTC)
PREVIOUS = datetime(2030, 3, 2, 9, tzinfo=UTC)
ACCOUNT = "a" * 32


def account(**fields: object) -> dict[str, object]:
    return {"data": {"viewer": {"accounts": [fields]}}}


class Cloudflare:
    def __init__(self) -> None:
        self.queries: list[tuple[str, dict[str, object]]] = []
        self.settings: dict[str, object] = {
            "enabled": True,
            "maxDuration": 31 * 86400,
            "notOlderThan": 32 * 86400,
            "maxPageSize": 2,
        }
        self.ops = [
            ("DeleteObject", 204, 1),
            ("GetObject", 200, 7),
            ("HeadObject", 403, 2),
            ("PutObject", 400, 1),
            ("PutObject", 401, 3),
            ("PutObject", 412, 4),
        ]
        self.payload = 500
        self.storage_time = "2030-03-02T23:00:00Z"

    def __call__(self, query: str, variables: dict[str, object]) -> dict[str, object]:
        self.queries.append((query, variables))
        assert variables["account"] == ACCOUNT and "objectName" not in query
        if "query Settings" in query:
            return account(settings={r2.OPS: self.settings, r2.STORAGE: self.settings})
        if "query Storage" in query:
            assert variables["bucket"] in r2.BUCKETS
            assert (
                variables["start"] == "2030-03-02T00:00:00Z"
                and variables["end"] == "2030-03-03T00:00:00Z"
            )
            return account(
                rows=[
                    {
                        "dimensions": {"datetime": self.storage_time},
                        "max": {"payloadSize": self.payload, "metadataSize": 20, "objectCount": 0},
                    }
                ]
            )
        filters = cast("dict[str,Any]", variables["filter"])
        assert filters["bucketName"] in r2.BUCKETS
        if "query OperationTotal" in query:
            return account(rows=[])
        assert "orderBy: [actionType_ASC, responseStatusCode_ASC]" in query
        assert "responseStatusCode" in query
        start = filters["datetime_geq"]
        end = filters["datetime_lt"]
        assert isinstance(start, str) and isinstance(end, str) and start < end
        data = self.ops
        if "OR" in filters:
            cursor = filters["OR"]
            after = cursor[0]["actionType_gt"], cursor[1]["responseStatusCode_gt"]
            assert after[0] == cursor[1]["actionType"]
            assert isinstance(after[0], str) and isinstance(after[1], int)
            data = [row for row in data if (row[0], row[1]) > (after[0], after[1])]
        return account(
            rows=[
                {"dimensions": {"actionType": a, "responseStatusCode": s}, "sum": {"requests": n}}
                for a, s, n in data[:2]
            ]
        )


def test_separate_estimates_include_failed_attempts_and_never_feed_billing() -> None:
    fake = Cloudflare()
    result = r2.observe(fake, ACCOUNT, NOW, PREVIOUS)
    n = len(r2.BUCKETS)
    assert result["state"] == "available" and result["last_good_at"] == "2030-03-03T10:00:00Z"
    assert result["through"] == "2030-03-02" and result["month"] == "2030-03"
    assert result["estimated_requests"] == {
        "class_a_attempts": 8 * n,
        "class_b_attempts": 9 * n,
        "free_attempts": n,
        "http_401_attempts": 3 * n,
        "http_403_attempts": 2 * n,
        "other_error_attempts": 5 * n,
    }
    assert (
        result["storage_sample"]["payload_bytes"] == 500 * n
        and result["storage_sample"]["metadata_bytes"] == 20 * n
    )
    assert any("OR" in cast("dict[str,object]", v.get("filter", {})) for _q, v in fake.queries)
    approved = {
        "through": "2030-03-02",
        "currency": "USD",
        "usage": {"class_a": 91},
        "charges_cents": {"node": 500},
    }
    assert build_report(approved | {"analytics": result}, [], NOW.date()) == build_report(
        approved, [], NOW.date()
    )
    assert (
        build_report(approved | {"analytics": result}, [], NOW.date())["usage"][
            "storage_milli_gb_month"
        ]
        is None
    )
    assert not any(
        word in json.dumps(result) for word in (ACCOUNT, "globalens-", "PutObject", "BadDigest")
    )


@pytest.mark.parametrize(
    "response",
    [
        {"errors": [{"message": "private provider data"}]},
        {"errors": [{"message": "private provider data"}], **account(rows=[])},
        {"data": None},
        {"data": {"viewer": {"accounts": []}}},
        account(rows=None),
    ],
)
def test_partial_or_missing_envelopes_are_unavailable(response: dict[str, Any]) -> None:
    def failure(_query: str, _variables: dict[str, object]) -> dict[str, Any]:
        return response

    result = r2.observe(failure, ACCOUNT, NOW, PREVIOUS)
    assert (
        result["state"] == "unavailable"
        and result["estimated_requests"] is result["storage_sample"] is None
    )
    assert result["last_good_at"] == "2030-03-02T09:00:00Z" and "private" not in json.dumps(result)


@pytest.mark.parametrize(
    "change",
    [
        "unknown-action",
        "empty",
        "no-storage",
        "limits",
        "retention",
        "unordered",
        "replayed-page",
        "negative",
        "timed-out",
        "stale-storage",
    ],
)
def test_incomplete_or_unattributable_measurement_keeps_previous_timestamp(change: str) -> None:
    fake = Cloudflare()
    if change == "unknown-action":
        fake.ops = [("FutureOperation", 200, 1)]
    elif change == "empty":
        fake.ops = []
    elif change == "limits":
        fake.settings["enabled"] = False
    elif change == "retention":
        fake.settings["notOlderThan"] = 86400
    elif change == "unordered":
        fake.ops.reverse()
    elif change == "negative":
        fake.payload = -1
    elif change == "stale-storage":
        fake.storage_time = "2030-03-01T20:00:00Z"

    def altered(query: str, variables: dict[str, object]) -> dict[str, object]:
        if change == "no-storage" and "query Storage" in query:
            return account(rows=[])
        if change == "timed-out" and "query Storage" in query:
            raise TimeoutError()
        filters = cast("dict[str,object]", variables.get("filter", {}))
        if change == "replayed-page" and "OR" in filters:
            return fake(
                query, variables | {"filter": {k: v for k, v in filters.items() if k != "OR"}}
            )
        return fake(query, variables)

    result = r2.observe(altered, ACCOUNT, NOW, PREVIOUS)
    assert result["state"] == "unavailable" and result["last_good_at"] == "2030-03-02T09:00:00Z"
    assert result["estimated_requests"] is None and result["storage_sample"] is None


def test_explicit_zero_rows_and_short_server_windows() -> None:
    fake = Cloudflare()
    fake.ops = [("GetObject", 200, 0)]
    fake.payload = 0
    fake.settings["maxDuration"] = 86400
    result = r2.observe(fake, ACCOUNT, NOW, None)
    assert (
        result["estimated_requests"]["class_a_attempts"]
        == result["estimated_requests"]["class_b_attempts"]
        == 0
    )
    filters = [
        cast("dict[str,object]", v["filter"]) for q, v in fake.queries if "query Operations" in q
    ]
    dates = {(f["datetime_geq"], f["datetime_lt"]) for f in filters}
    assert dates == {
        ("2030-03-01T00:00:00Z", "2030-03-02T00:00:00Z"),
        ("2030-03-02T00:00:00Z", "2030-03-03T00:00:00Z"),
    }


def test_first_day_of_new_month_has_no_complete_utc_day() -> None:
    fake = Cloudflare()
    result = r2.observe(fake, ACCOUNT, datetime(2030, 4, 1, tzinfo=UTC), NOW)
    assert result["state"] == "unavailable" and result["through"] is None and not fake.queries
    assert result["last_good_at"] == "2030-03-03T10:00:00Z"


@pytest.fixture
def child_import_path(monkeypatch: pytest.MonkeyPatch) -> None:
    # pytest importlib mode does not put the fake provider's package on a fresh process's path.
    monkeypatch.setattr(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path])


@pytest.mark.usefixtures("child_import_path")
def test_current_failure_preserves_last_success_across_jobs(tmp_path: Path) -> None:
    out = tmp_path / "observation.json"
    fake = Cloudflare()
    good = r2.record_observation(out, fake, ACCOUNT, NOW)
    assert good["state"] == "available" and out.stat().st_mode & 0o777 == 0o600
    fake.settings["enabled"] = False
    later = NOW + timedelta(minutes=30)
    bad = r2.record_observation(out, fake, ACCOUNT, later)
    assert bad["state"] == "unavailable" and bad["last_good_at"] == good["attempted_at"]
    assert bad["estimated_requests"] is None and json.loads(out.read_bytes()) == bad
    before = len(fake.queries)
    assert r2.record_observation(out, fake, ACCOUNT, NOW) == bad and len(fake.queries) == before


def test_http_transport_posts_only_to_fixed_provider_and_bounds_input(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from io import BytesIO
    from urllib.request import Request

    requests: list[Request] = []
    responses = [b'{"data":{}}', b" " * (r2.MAX_RESPONSE + 1)]

    class FakeOpener:
        def open(self, req: Request, timeout: int) -> BytesIO:
            assert timeout > 0
            requests.append(req)
            return BytesIO(responses.pop(0))

    def opener(*_handlers: object) -> FakeOpener:
        return FakeOpener()

    monkeypatch.setattr(r2.urllib.request, "build_opener", opener)
    query = r2.cloudflare_query("synthetic-read-token")
    assert query("query Settings{}", {"account": ACCOUNT}) == {"data": {}}
    req = requests[0]
    assert (
        req.get_method() == "POST"
        and req.full_url == "https://api.cloudflare.com/client/v4/graphql"
    )
    assert req.get_header("Authorization") == "Bearer synthetic-read-token"
    assert isinstance(req.data, bytes) and json.loads(req.data) == {
        "query": "query Settings{}",
        "variables": {"account": ACCOUNT},
    }
    with pytest.raises(ValueError, match="oversized"):
        query("query Settings{}", {})
    with pytest.raises(ValueError, match="credential"):
        r2.cloudflare_query("invalid\ncredential")


def test_empty_grouped_data_needs_positive_confirmation_of_zero() -> None:
    fake = Cloudflare()
    fake.ops = []

    def with_zero(document: str, variables: dict[str, object]) -> dict[str, object]:
        if "query OperationTotal" in document:
            return account(rows=[{"sum": {"requests": 0}}])
        return fake(document, variables)

    result = r2.observe(with_zero, ACCOUNT, NOW, None)
    assert result["state"] == "available" and result["estimated_requests"]["class_a_attempts"] == 0


class HungProvider:
    def __init__(self, started: Path) -> None:
        self.started = started

    def __call__(self, _document: str, _variables: dict[str, object]) -> object:
        from threading import Event

        self.started.touch()
        Event().wait()


@pytest.mark.usefixtures("child_import_path")
def test_hung_provider_releases_lock_and_preserves_prior_timestamp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import fcntl
    from time import monotonic

    output = tmp_path / "record.json"
    good = r2.record_observation(output, Cloudflare(), ACCOUNT, NOW)
    assert good["state"] == "available"
    started = tmp_path / "provider-started"
    monkeypatch.setattr(r2, "RUN_TIMEOUT", 1.5)
    start = monotonic()
    failed = r2.record_observation(
        output, HungProvider(started), ACCOUNT, NOW + timedelta(minutes=1)
    )
    assert started.exists() and monotonic() - start < 8
    assert failed["state"] == "unavailable" and failed["last_good_at"] == good["last_good_at"]
    with (tmp_path / "record.json.lock").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(BlockingIOError):
            r2.record_observation(output, Cloudflare(), ACCOUNT, NOW + timedelta(minutes=2))
    assert json.loads(output.read_bytes()) == failed


def test_request_ceiling_counts_pages_empty_confirmations_and_storage(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake = Cloudflare()
    fake.ops = []
    requests: list[str] = []

    def explicit_zero(document: str, variables: dict[str, object]) -> dict[str, object]:
        requests.append(document)
        if "query OperationTotal" in document:
            return account(rows=[{"sum": {"requests": 0}}])
        return fake(document, variables)

    assert r2.observe(explicit_zero, ACCOUNT, NOW, PREVIOUS)["state"] == "available"
    assert len(requests) == 1 + 3 * len(r2.BUCKETS) == 19
    fake = Cloudflare()
    requests.clear()
    monkeypatch.setattr(r2, "MAX_REQUESTS", 8)
    assert r2.observe(explicit_zero, ACCOUNT, NOW, PREVIOUS)["state"] == "unavailable"
    assert len(requests) == 8
    assert any("query Storage" in q for q in requests)
    assert any("OR" in cast("dict[str,object]", v.get("filter", {})) for _q, v in fake.queries)
