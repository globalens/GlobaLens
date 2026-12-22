"""How late does GDELT put its GKG files up? The evidence behind the stopped-feed alarm
(apps/worker/src/worker/freshness.py).

    uv run --no-sync python bench/feed_lateness.py --days 14 [--ledger metrics/ledger.jsonl]

Asks GDELT's server for the headers of every file of the last whole days, never a body, and
reads when each was last modified. For each stream it replays those times and reports the
oldest that the newest file on offer ever became before the next one arrived. The pipeline adds
its own polling, loading and publishing time to that.
"""

import argparse
import http.client
import json
import statistics
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

HOST = "data.gdeltproject.org"
Q = timedelta(minutes=15)
SUFFIX = {"english": ".gkg.csv.zip", "translated": ".translation.gkg.csv.zip"}
_local = threading.local()


def uploaded(job: tuple[str, datetime]) -> datetime | None:
    """When the file was last modified, or None if the server does not have it."""
    stream, stamp = job
    for attempt in range(3):
        conn = getattr(_local, "conn", None) or http.client.HTTPSConnection(HOST, timeout=30)
        _local.conn = conn
        try:
            conn.request("HEAD", f"/gdeltv2/{stamp:%Y%m%d%H%M%S}{SUFFIX[stream]}")
            reply = conn.getresponse()
            reply.read()
        except (OSError, http.client.HTTPException):
            _local.conn = None
            if attempt == 2:
                raise
            continue
        if reply.status == 404:
            return None
        modified = reply.getheader("Last-Modified")
        if reply.status != 200 or modified is None:
            raise RuntimeError(f"unexpected answer: {reply.status}")
        return parsedate_to_datetime(modified)
    raise AssertionError("unreachable")


def summarize(times: dict[datetime, datetime | None]) -> dict[str, Any]:
    """Minutes from stamp to upload, and the greatest age of the newest file on offer."""
    found = {stamp: at for stamp, at in times.items() if at is not None}
    delays = sorted((at - stamp).total_seconds() / 60 for stamp, at in found.items())
    oldest, newest = 0.0, None
    for at, stamp in sorted((at, stamp) for stamp, at in found.items()):
        if newest is not None:
            oldest = max(oldest, (at - newest).total_seconds() / 60)
        newest = max(newest or stamp, stamp)
    return {
        "files": len(found),
        "missing": len(times) - len(found),
        "delay_min": round(delays[0], 1),
        "delay_p50": round(statistics.median(delays), 1),
        "delay_max": round(delays[-1], 1),
        "oldest_newest_file": round(oldest, 1),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=14)
    parser.add_argument("--ledger", type=Path)
    args = parser.parse_args()
    end = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    stamps = [end - Q * i for i in range(1, 96 * args.days + 1)]
    jobs = [(stream, stamp) for stamp in stamps for stream in SUFFIX]
    with ThreadPoolExecutor(6) as pool:
        times = list(pool.map(uploaded, jobs))
    detail: dict[str, Any] = {
        stream: summarize(
            {stamp: at for (s, stamp), at in zip(jobs, times, strict=True) if s == stream}
        )
        for stream in SUFFIX
    }
    git = ["git", "describe", "--always", "--dirty=+dirty", "--abbrev=40", "--exclude=*"]
    line = {
        "metric": "gdelt_gkg_newest_file_age_max_minutes",
        "value": max(detail[s]["oldest_newest_file"] for s in SUFFIX),
        "unit": "minutes",
        "ci": None,
        "commit": subprocess.check_output(git, text=True).strip(),
        "dataset_version": f"gdelt-gkg-headers:{stamps[-1]:%Y%m%d}-{stamps[0]:%Y%m%d}",
        "script": "bench/feed_lateness.py",
        "ts": datetime.now(UTC).isoformat(timespec="seconds"),
        "label": "measured",
        "source": "production",
        "detail": detail,
    }
    text = json.dumps(line)
    print(text)
    if args.ledger:
        with args.ledger.open("a", encoding="utf-8") as ledger:
            ledger.write(text + "\n")


if __name__ == "__main__":
    main()
