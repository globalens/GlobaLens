"""Measure startup of two R2 clients in a fresh, network-disabled worker image with PR #38."""

import importlib
import json
import os
import sys
import time
from pathlib import Path


def usage() -> dict[str, int]:
    group = Path("/sys/fs/cgroup")
    stats = dict(line.split() for line in (group / "memory.stat").read_text().splitlines())
    status = dict(line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines())
    return {
        "rss": int(status["VmRSS"].split()[0]) * 1024,
        "rss_peak": int(status["VmHWM"].split()[0]) * 1024,
        "current": int((group / "memory.current").read_text()),
        "peak": int((group / "memory.peak").read_text()),
        "anon": int(stats["anon"]),
        "file": int(stats["file"]),
    }


def main(role: str) -> None:
    if role not in ("work", "publish"):
        raise ValueError("expected work or publish")
    # This optional probe runs inside the worker image built with the R2 adapter.
    make_store = importlib.import_module("worker.__main__").configured_store
    os.environ["GL_STORE_DIR"] = "/tmp"
    make_store(role)
    time.sleep(0.25)
    before = usage()
    del os.environ["GL_STORE_DIR"]
    os.environ["GL_R2_ACCOUNT_ID"] = "0" * 32
    os.environ["GL_R2_SECRETS_DIR"] = "/dummy"
    store = make_store(role)
    # Keep both clients alive through the reading without making a data request.
    if len(store._clients) != 2:
        raise ValueError("the adapter did not construct two clients")
    time.sleep(0.25)
    after = usage()
    print(
        json.dumps(
            {
                "role": role,
                "clients": 2,
                "before": before,
                "after": after,
                "delta": {key: after[key] - n for key, n in before.items()},
            }
        )
    )


if __name__ == "__main__":
    main(sys.argv[1])
