"""Validate each public report and prevent a late cost snapshot from discarding evidence."""

import json
from collections.abc import Collection
from datetime import datetime, timedelta
from typing import Any, cast

from .. import stats
from ..cost import report as cost

MAX_BODY = 16_384


def record(value: object, keys: Collection[str]) -> dict[str, Any]:
    if not isinstance(value, dict) or set(cast("dict[str, Any]", value)) != set(keys):
        raise ValueError("unexpected fields in report")
    return cast("dict[str, Any]", value)


def encoded(value: object) -> bytes:
    result = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    if len(result) > MAX_BODY:
        raise ValueError("oversize report")
    return result


def count(value: object) -> int:
    if type(value) is not int or not 0 <= value <= 2**53 - 1:
        raise ValueError("invalid count")
    return value


def validate_cost(raw: object, generated: datetime) -> dict[str, Any]:
    obj = record(
        raw, ["v", "month", "through", "ledger_through", "charges_cents", "usage", "one_off_cents"]
    )
    day = cost.day(obj["ledger_through"])
    if (
        type(obj["v"]) is not int
        or obj["v"] != 1
        or day != generated.date()
        or obj["month"] != day.isoformat()[:7]
    ):
        raise ValueError("invalid cost date or version")
    for field, names in (("charges_cents", cost.CHARGES), ("usage", cost.USAGE)):
        for val in record(obj[field], names).values():
            if val is not None:
                cost.amount(val, signed=field == "charges_cents")
                if obj["through"] is None:
                    raise ValueError("undated evidence")
    if obj["through"] is not None:
        cutoff = cost.day(obj["through"])
        if not day.replace(day=1) <= cutoff <= day:
            raise ValueError("invalid cost cutoff")
    one_off = obj["one_off_cents"]
    if not cost.is_record(one_off) or set(one_off) - set(cost.ONE_OFF):
        raise ValueError("unexpected one-off")
    for val in one_off.values():
        cost.amount(val, signed=True)
    return obj


def validate_stats(raw: object, generated: datetime) -> dict[str, Any]:
    names = ["v", "generated_at", "start", "end", "streams", "publisher"]
    # Absent from the reports made before damaged files were set aside.
    if isinstance(cast("Any", raw), dict) and "set_aside" in cast("dict[str, Any]", raw):
        names.append("set_aside")
    obj = record(raw, names)
    if (
        type(obj["v"]) is not int
        or obj["v"] != 1
        or stats.timestamp(obj["generated_at"]) != generated
    ):
        raise ValueError("invalid stats date or version")
    start, end = stats.timestamp(obj["start"]), stats.timestamp(obj["end"])
    if (
        not timedelta(0) < end - start <= stats.WEEK
        or end > generated - stats.DAY
        or any(t.minute % 15 or t.second or t.microsecond for t in (start, end))
    ):
        raise ValueError("invalid reporting window")
    slots = int((end - start).total_seconds()) // 900
    streams = record(obj["streams"], ["english", "translated"])
    keys = [
        "expected",
        "known_gaps",
        "published",
        "grid_30m",
        "complete_24h",
        "observed_lag_n",
        "observed_p50_s",
        "observed_p95_s",
    ]
    # Both streams must use the same shape, including when a new sender reads an old object.
    full_grid = isinstance(streams["english"], dict) and "ledger_30m" in streams["english"]
    if full_grid:
        keys.append("ledger_30m")
    for stream in streams.values():
        fields = record(stream, keys)
        n, observed = count(fields["published"]), count(fields["observed_lag_n"])
        if count(fields["expected"]) + count(fields["known_gaps"]) != slots or not (
            count(fields["grid_30m"]) <= count(fields["complete_24h"]) <= n <= fields["expected"]
            and observed <= n
        ):
            raise ValueError("inconsistent slot counts")
        if full_grid and count(fields["ledger_30m"]) > fields["grid_30m"] + fields["known_gaps"]:
            raise ValueError("inconsistent full-grid count")
        p50, p95 = fields["observed_p50_s"], fields["observed_p95_s"]
        if (
            observed
            and count(p50) > count(p95)
            or not observed
            and (p50 is not None or p95 is not None)
        ):
            raise ValueError("inconsistent lag sample")
    pub = record(obj["publisher"], ["completed_passes", "measured_passes", "puts", "bytes"])
    if count(pub["measured_passes"]) > count(pub["completed_passes"]):
        raise ValueError("inconsistent pass counts")
    for key in ("puts", "bytes"):
        if pub["measured_passes"]:
            count(pub[key])
        elif pub[key] is not None:
            raise ValueError("missing measurement reported as a number")
    if "set_aside" in obj:
        for value in record(obj["set_aside"], ["now", "repaired_7d"]).values():
            count(value)
    return obj


def retain_cost(old: dict[str, Any], new: dict[str, Any]) -> dict[str, Any]:
    """Both money and metered usage use the same inclusive cutoff in schema v1."""
    if old["month"] != new["month"] or old["through"] is None:
        return new
    fields = ("charges_cents", "usage")
    if new["through"] == old["through"]:
        return new | {
            f: {k: old[f][k] if v is None else v for k, v in new[f].items()} for f in fields
        }
    lost = any(old[f][k] is not None and v is None for f in fields for k, v in new[f].items())
    if new["through"] is None or new["through"] < old["through"] or lost:
        return new | {k: old[k] for k in ("through", *fields)}
    return new


def validate(kind: str, raw: object, generated: datetime) -> dict[str, Any]:
    if kind == "cost":
        return validate_cost(raw, generated)
    if kind == "stats":
        return validate_stats(raw, generated)
    raise ValueError("unknown report")
