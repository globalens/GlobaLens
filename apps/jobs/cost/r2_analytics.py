"""Private project R2 activity observations. Billing quantities come from separate evidence."""

import fcntl
import http.client
import json
import multiprocessing
import os
import re
import tempfile
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from multiprocessing.connection import Connection
from pathlib import Path
from typing import Any, cast

from .report import read_input

# P1 storage outputs plus the separately provisioned OpenTofu state bucket.
BUCKETS = (
    "globalens-raw",
    "globalens-lake",
    "globalens-cdn",
    "globalens-fixtures",
    "globalens-exports",
    "globalens-tofu-state",
)
OPS = "r2OperationsAdaptiveGroups"
STORAGE = "r2StorageAdaptiveGroups"
CLASS_A = {
    "ListBuckets",
    "PutBucket",
    "ListObjects",
    "PutObject",
    "CopyObject",
    "CompleteMultipartUpload",
    "CreateMultipartUpload",
    "LifecycleStorageTierTransition",
    "ListMultipartUploads",
    "UploadPart",
    "UploadPartCopy",
    "ListParts",
    "PutBucketEncryption",
    "PutBucketCors",
    "PutBucketLifecycleConfiguration",
}
CLASS_B = {
    "HeadBucket",
    "HeadObject",
    "GetObject",
    "UsageSummary",
    "GetBucketEncryption",
    "GetBucketLocation",
    "GetBucketCors",
    "GetBucketLifecycleConfiguration",
}
FREE = {"DeleteObject", "DeleteBucket", "AbortMultipartUpload"}
Query = Callable[[str, dict[str, object]], object]
MAX_RESPONSE = 1024 * 1024
MAX_REQUESTS = 240  # Leave headroom within the default 300 GraphQL queries per five minutes.
RUN_TIMEOUT = 240.0  # Wall-clock seconds, including DNS, TLS, reads and every page.

SETTINGS_QUERY = """query Settings($account: string!) {
  viewer { accounts(filter: {accountTag: $account}) { settings {
    r2OperationsAdaptiveGroups { enabled maxPageSize maxDuration notOlderThan }
    r2StorageAdaptiveGroups { enabled maxPageSize maxDuration notOlderThan }
  } } }
}"""
STORAGE_QUERY = """query Storage($account: string!, $bucket: string!, $start: Time!, $end: Time!) {
  viewer { accounts(filter: {accountTag: $account}) {
    rows: r2StorageAdaptiveGroups(limit: 1, orderBy: [datetime_DESC], filter: {
      bucketName: $bucket, datetime_geq: $start, datetime_lt: $end
    }) { dimensions { datetime } max { payloadSize metadataSize objectCount } }
  } }
}"""
OPS_QUERY = """query Operations($account: string!,
    $filter: AccountR2OperationsAdaptiveGroupsFilter_InputObject!, $limit: uint64!) {
  viewer { accounts(filter: {accountTag: $account}) {
    rows: r2OperationsAdaptiveGroups(limit: $limit, filter: $filter,
      orderBy: [actionType_ASC, responseStatusCode_ASC]) {
      dimensions { actionType responseStatusCode } sum { requests }
    }
  } }
}"""
ZERO_QUERY = """query OperationTotal($account: string!,
    $filter: AccountR2OperationsAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: {accountTag: $account}) {
    rows: r2OperationsAdaptiveGroups(limit: 1, filter: $filter) { sum { requests } }
  } }
}"""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: object, **kwargs: object) -> None:
        return None


def cloudflare_query(token: str) -> Query:
    """Use only the caller's scoped, read-only token. Never traverse a redirect or ambient proxy."""
    if (
        not token
        or not token.isascii()
        or not token.isprintable()
        or any(c.isspace() for c in token)
    ):
        raise ValueError("invalid analytics credential")
    return _ProviderQuery(token)


@dataclass(frozen=True)
class _ProviderQuery:
    token: str = field(repr=False)

    def __call__(self, document: str, variables: dict[str, object]) -> object:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
        req = urllib.request.Request(
            "https://api.cloudflare.com/client/v4/graphql",
            data=json.dumps({"query": document, "variables": variables}).encode(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.token}"},
        )
        with opener.open(req, timeout=15) as response:
            data = response.read(MAX_RESPONSE + 1)
        if len(data) > MAX_RESPONSE:
            raise ValueError("oversized analytics response")
        return json.loads(data)


def _object(value: object) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("invalid analytics object")
    return cast("dict[str,Any]", value)


def _account(query: Query, document: str, variables: dict[str, object]) -> dict[str, Any]:
    response = _object(query(document, variables))
    if response.get("errors") not in (None, []):
        raise ValueError("incomplete GraphQL response")
    accounts = _object(_object(response["data"])["viewer"])["accounts"]
    if not isinstance(accounts, list) or len(cast("list[object]", accounts)) != 1:
        raise ValueError("account unavailable")
    return _object(cast("list[object]", accounts)[0])


def _rows(account: Mapping[str, Any]) -> list[dict[str, Any]]:
    records = account["rows"]
    if not isinstance(records, list):
        raise ValueError("dataset unavailable")
    return [_object(row) for row in cast("list[object]", records)]


def _integer(value: object, minimum: int = 0) -> int:
    if type(value) is not int or not minimum <= value <= 2**53 - 1:
        raise ValueError("invalid analytics quantity")
    return value


def _timestamp(stamp: datetime) -> str:
    if stamp.utcoffset() is None:
        raise ValueError("analytics timestamps require an offset")
    return stamp.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _operation_page(totals: dict[str, int], row: dict[str, Any]) -> tuple[str, int]:
    dims = _object(row["dimensions"])
    name = dims["actionType"]
    status = _integer(dims["responseStatusCode"], 100)
    count = _integer(_object(row["sum"])["requests"])
    if not isinstance(name, str) or status > 599:
        raise ValueError("invalid operation")
    if name in CLASS_A:
        field = "class_a_attempts"
    elif name in CLASS_B:
        field = "class_b_attempts"
    elif name in FREE:
        field = "free_attempts"
    else:
        raise ValueError("unclassified operation")
    totals[field] += count
    if status == 401:
        totals["http_401_attempts"] += count
    elif status == 403:
        totals["http_403_attempts"] += count
    elif status >= 400:
        totals["other_error_attempts"] += count
    return name, status


def _count(
    query: Query,
    account: str,
    bucket: str,
    start: datetime,
    end: datetime,
    limit: int,
    totals: dict[str, int],
) -> None:
    filters: dict[str, object] = {
        "bucketName": bucket,
        "datetime_geq": _timestamp(start),
        "datetime_lt": _timestamp(end),
    }
    after: tuple[str, int] | None = None
    while True:
        scoped = filters.copy()
        if after is not None:
            scoped["OR"] = [
                {"actionType_gt": after[0]},
                {"actionType": after[0], "responseStatusCode_gt": after[1]},
            ]
        page = _rows(
            _account(query, OPS_QUERY, {"account": account, "filter": scoped, "limit": limit})
        )
        if len(page) > limit:
            raise ValueError("invalid analytics page size")
        if not page and after is None:
            # Empty dimensions also occur for unavailable data. Demand an explicit zero aggregate.
            total = _rows(_account(query, ZERO_QUERY, {"account": account, "filter": filters}))
            if len(total) != 1 or _integer(_object(total[0]["sum"])["requests"]) != 0:
                raise ValueError("no confirmed operations coverage")
        for row in page:
            group = _operation_page(totals, row)
            if after is not None and group <= after:
                raise ValueError("non-advancing analytics page")
            after = group
        if len(page) < limit:
            return


def _limits(settings: dict[str, Any], dataset: str, age_seconds: float) -> tuple[int, int]:
    item = _object(settings[dataset])
    if item.get("enabled") is not True or _integer(item["notOlderThan"]) < age_seconds:
        raise ValueError("analytics dataset coverage unavailable")
    return _integer(item["maxDuration"], 1), min(_integer(item["maxPageSize"], 1), 1000)


def _unavailable(observed: str, previous: str | None) -> dict[str, Any]:
    return {
        "state": "unavailable",
        "month": observed[:7],
        "through": None,
        "attempted_at": observed,
        "last_good_at": previous,
        "estimated_requests": None,
        "storage_sample": None,
    }


def observe(
    query: Query, account: str, now: datetime, last_good_at: datetime | None
) -> dict[str, Any]:
    """Read the completed part of the current UTC calendar month. Discard all partial totals."""
    if not re.fullmatch(r"[a-f0-9]{32}", account):
        raise ValueError("invalid analytics account")
    observed = _timestamp(now)
    previous = _timestamp(last_good_at) if last_good_at else None
    if previous and previous > observed:
        raise ValueError("last good analytics timestamp is in the future")
    end = now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    start = end.replace(day=1)
    day = end - timedelta(days=1)
    empty = _unavailable(observed, previous)
    calls = 0

    def issue(document: str, variables: dict[str, object]) -> object:
        nonlocal calls
        if calls >= MAX_REQUESTS:
            raise ValueError("analytics request budget exhausted")
        calls += 1
        return query(document, variables)

    if start == end:
        return empty
    try:
        settings = _object(_account(issue, SETTINGS_QUERY, {"account": account})["settings"])
        op_duration, page = _limits(settings, OPS, (now - start).total_seconds())
        storage_duration, _ = _limits(settings, STORAGE, (now - day).total_seconds())
        # Whole-day windows keep the coverage cutoff unambiguous. Respect smaller plan limits.
        span = min(op_duration, 31 * 86400) // 86400
        if span < 1 or storage_duration < 86400:
            raise ValueError("insufficient query window")
        totals: dict[str, int] = dict.fromkeys(
            (
                "class_a_attempts",
                "class_b_attempts",
                "free_attempts",
                "http_401_attempts",
                "http_403_attempts",
                "other_error_attempts",
            ),
            0,
        )
        payload = metadata = objects = 0
        samples: list[datetime] = []
        for bucket in BUCKETS:
            cursor = start
            while cursor < end:
                stop = min(cursor + timedelta(days=span), end)
                _count(issue, account, bucket, cursor, stop, page, totals)
                cursor = stop
            rows = _rows(
                _account(
                    issue,
                    STORAGE_QUERY,
                    {
                        "account": account,
                        "bucket": bucket,
                        "start": _timestamp(day),
                        "end": _timestamp(end),
                    },
                )
            )
            if len(rows) != 1:
                raise ValueError("missing storage gauge")
            row = rows[0]
            fields = _object(row["max"])
            sample = datetime.fromisoformat(_object(row["dimensions"])["datetime"])
            if sample.utcoffset() is None or not day <= sample < end:
                raise ValueError("storage gauge outside requested day")
            samples.append(sample)
            payload += _integer(fields["payloadSize"])
            metadata += _integer(fields["metadataSize"])
            objects += _integer(fields["objectCount"])
        storage = {
            "payload_bytes": _integer(payload),
            "metadata_bytes": _integer(metadata),
            "object_count": _integer(objects),
            "earliest_sample_at": _timestamp(min(samples)),
            "latest_sample_at": _timestamp(max(samples)),
        }
        return empty | {
            "state": "available",
            "through": str(day.date()),
            "last_good_at": observed,
            "estimated_requests": {k: _integer(v) for k, v in totals.items()},
            "storage_sample": storage,
        }
    except (
        ValueError,
        TypeError,
        KeyError,
        OverflowError,
        OSError,
        http.client.HTTPException,
        RecursionError,
    ):
        return empty


def _sample_child(
    out: Connection, query: Query, account: str, now: datetime, previous: datetime | None
) -> None:
    with out:
        try:
            result = observe(query, account, now, previous)
        except Exception:
            # A job error must not emit raw provider data or credentials in a child traceback.
            result = _unavailable(_timestamp(now), _timestamp(previous) if previous else None)
        out.send(result)


def _timed_sample(
    query: Query, account: str, now: datetime, previous: datetime | None
) -> dict[str, Any]:
    # Socket timeouts cannot bound DNS or a server that trickles response bytes indefinitely.
    # The protected sampler owns this disposable child and terminates it at the wall deadline.
    context = multiprocessing.get_context("spawn")
    receive, send = context.Pipe(duplex=False)
    child = context.Process(target=_sample_child, args=(send, query, account, now, previous))
    try:
        child.start()
        send.close()
        if receive.poll(RUN_TIMEOUT):
            try:
                return _object(receive.recv())
            except EOFError:
                pass
        return _unavailable(_timestamp(now), _timestamp(previous) if previous else None)
    finally:
        receive.close()
        send.close()
        if child.pid is not None:
            if child.is_alive():
                child.kill()
            child.join(timeout=1)
            if not child.is_alive():
                child.close()


def record_observation(path: Path, query: Query, account: str, now: datetime) -> dict[str, Any]:
    """Atomically replace one private job-state file and preserve its last good observation time."""
    attempted = _timestamp(now)
    # This job targets the Linux node. Serializing samplers also prevents an older scheduled
    # invocation from replacing a newer healthy observation after a slow network response.
    lock = path.with_name(path.name + ".lock")
    with os.fdopen(os.open(lock, os.O_CREAT | os.O_RDWR, 0o600), "r+b") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            old = _object(read_input(path))
            if old["attempted_at"] >= attempted:
                return old
            previous = (
                datetime.fromisoformat(old["last_good_at"])
                if old["last_good_at"] is not None
                else None
            )
        except FileNotFoundError:
            previous = None
        observation = _timed_sample(query, account, now, previous)
        with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as output:
            temp = Path(output.name)
            try:
                json.dump(observation, output, sort_keys=True, separators=(",", ":"))
                output.write("\n")
                output.flush()
                os.fsync(output.fileno())
                output.close()
                os.replace(temp, path)
            finally:
                temp.unlink(missing_ok=True)
        return observation
