"""Deleting previews, against a stand-in for Cloudflare on this machine and one for gh."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "workers.py"
MISSING = (404, {"success": False, "errors": [{"code": 10007, "message": "no such Worker"}]})
DENIED = (403, {"success": False, "errors": [{"code": 10000, "message": "Authentication error"}]})


class Cloudflare(ThreadingHTTPServer):
    def __init__(self) -> None:
        super().__init__(("127.0.0.1", 0), Handler)
        self.workers: set[str] = set()
        self.calls: list[str] = []
        self.answer: tuple[int, object] | None = None


class Handler(BaseHTTPRequestHandler):
    server: Cloudflare  # pyright: ignore[reportIncompatibleVariableOverride]

    def reply(self, status: int, body: object) -> None:
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_any(self) -> None:
        self.server.calls.append(f"{self.command} {self.path}")
        assert self.headers["Authorization"] == "Bearer test"
        if self.server.answer:
            return self.reply(*self.server.answer)
        name = self.path.partition("/workers/scripts")[2].partition("?")[0].removeprefix("/")
        if self.command == "GET":
            listed = [{"id": worker} for worker in sorted(self.server.workers)]
            return self.reply(200, {"success": True, "errors": [], "result": listed})
        if name not in self.server.workers:
            return self.reply(*MISSING)
        self.server.workers.remove(name)
        return self.reply(200, {"success": True, "errors": [], "result": None})

    do_GET = do_DELETE = handle_any

    def log_message(self, format: str, *args: object) -> None:
        pass


@pytest.fixture
def cloudflare() -> Iterator[Cloudflare]:
    server = Cloudflare()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()
    server.server_close()


def run(
    folder: Path, cloudflare: Cloudflare, *args: str, pulls: dict[int, str] | None = None
) -> subprocess.CompletedProcess[str]:
    cases = "".join(f"*/pulls/{n}) echo {state};; " for n, state in (pulls or {}).items())
    (folder / "gh").write_text(f'#!/bin/sh\ncase "$2" in {cases}*) exit 1;; esac\n')
    (folder / "gh").chmod(0o755)
    return subprocess.run(
        [sys.executable, "-I", str(SCRIPT), *args],
        env={
            "PATH": f"{folder}:/usr/bin:/bin",
            "GITHUB_REPOSITORY": "o/r",
            "CLOUDFLARE_API": f"http://127.0.0.1:{cloudflare.server_port}",
            "CLOUDFLARE_API_TOKEN": "test",
            "CLOUDFLARE_ACCOUNT_ID": "0" * 32,
        },
        capture_output=True,
        text=True,
        check=False,
    )


def test_a_preview_is_deleted_and_nothing_else_can_be(
    tmp_path: Path, cloudflare: Cloudflare
) -> None:
    cloudflare.workers = {"globalens", "globalens-preview"}
    done = run(tmp_path, cloudflare, "delete", "globalens-preview")
    assert (done.returncode, done.stdout) == (0, "Deleted globalens-preview.\n")
    for name in ("globalens", "globalens-pr-", "globalens-pr-1/../globalens"):
        assert run(tmp_path, cloudflare, "delete", name).returncode == 1
    assert cloudflare.workers == {"globalens"}
    assert len(cloudflare.calls) == 1


def test_only_a_clear_answer_counts_as_already_gone(tmp_path: Path, cloudflare: Cloudflare) -> None:
    done = run(tmp_path, cloudflare, "delete", "globalens-preview")
    assert (done.returncode, done.stdout) == (0, "There was no globalens-preview.\n")
    broken: tuple[int, Any] = (500, {"success": False, "errors": []})
    for answer in (DENIED, (404, "<html>"), broken, (200, "{}")):
        cloudflare.answer = answer
        done = run(tmp_path, cloudflare, "delete", "globalens-preview")
        assert done.returncode == 1 and "::error" in done.stdout


def test_the_sweep_deletes_the_pages_of_closed_pull_requests_alone(
    tmp_path: Path, cloudflare: Cloudflare
) -> None:
    kept = {"globalens", "globalens-preview", "globalens-pr-2", "globalens-pr-x", "another"}
    cloudflare.workers = {*kept, "globalens-pr-1", "globalens-pr-30"}
    pulls = {1: "closed", 2: "open", 30: "closed"}
    done = run(tmp_path, cloudflare, "sweep", pulls=pulls)
    assert done.returncode == 0, done.stdout
    assert cloudflare.workers == kept


def test_a_page_stays_when_github_does_not_answer_and_the_run_is_red(
    tmp_path: Path, cloudflare: Cloudflare
) -> None:
    cloudflare.workers = {"globalens-pr-1", "globalens-pr-2"}
    done = run(tmp_path, cloudflare, "sweep", pulls={2: "closed"})
    assert done.returncode == 1 and "pull request 1" in done.stdout
    # The one that can be decided is still done.
    assert cloudflare.workers == {"globalens-pr-1"}
