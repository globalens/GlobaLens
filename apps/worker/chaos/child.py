"""The processes of a run: each the real `python -m worker <role>`, held on a leash.

Each runs `worker.__main__.main`, unchanged, on a real connection and a real folder. Four things
around it are the harness's:

- **It stops and asks before every lasting effect**, and again right after it: a statement that
  writes, a commit, an object's rename into place, the pointer's compare-and-replace. While it
  waits it does nothing, so the harness can kill or freeze it at exactly that point, or let another
  process go first.
- **Sleep is the harness's.** The loops' `stop.wait(60)` ends when the harness's clock says so.
- **Time is the database's**, as in production, and the harness set the database's clock.
- **GDELT is on this machine.** The addresses are the real ones; the connection goes to a local
  port. Everything else of `feed.http_get` runs as written.

Started by `control.py` with a socket. Not useful on its own.
"""

import contextlib
import faulthandler
import http.client
import importlib
import json
import os
import signal
import socket
import sys
import threading
import traceback
import urllib.request
from collections.abc import Generator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import psycopg

from apps.worker.chaos import mutants, places

Reply = dict[str, Any]


class Leash:
    """The line to the harness: one JSON object each way, and nothing happens in between."""

    def __init__(self, fd: int) -> None:
        self._line = socket.socket(fileno=fd).makefile("rwb")
        self.now = ""

    def ask(self, at: str, site: str = "", **more: object) -> Reply:
        self._line.write(json.dumps({"at": at, "site": site, **more}).encode() + b"\n")
        self._line.flush()
        answer = self._line.readline()
        if not answer:
            os._exit(70)  # the harness is gone
        reply: Reply = json.loads(answer)
        self.now = reply["now"]
        return reply


leash: Leash

UNLISTED = 71
"""The exit status of a process that was about to do something the harness knows nothing about."""


def _writes(query: Any) -> bool:
    try:
        return places.writes(query if isinstance(query, str) else "")
    except places.Unlisted as error:
        # Not an exception: the program would log it as a failed walk and go on.
        print(f"UNLISTED: {error}", file=sys.stderr, flush=True)
        os._exit(UNLISTED)


def _site(*skip: str) -> tuple[str, Any]:
    """The function of the worker that is doing this, as `module.function`, and its frame."""
    frame: Any = sys._getframe(2)  # pyright: ignore[reportPrivateUsage]
    while frame is not None:
        module: str = frame.f_globals.get("__name__", "")
        if module.startswith("worker.") and frame.f_code.co_name not in skip:
            return f"{module.rsplit('.', 1)[-1]}.{frame.f_code.co_name}", frame
        frame = frame.f_back
    raise RuntimeError("no function of the worker is on the stack")


# --- The database ----------------------------------------------------------------------------


class Connection(psycopg.Connection[tuple[Any, ...]]):
    """A connection that asks before each statement that writes, and before each commit."""

    _open = False  # inside an explicit transaction
    _writes = 0  # statements of it that changed a row
    _changed = 0  # rows they changed

    def execute(self, query: Any, params: Any = None, **options: Any) -> Any:
        writes = _writes(query)
        site, _ = _site("_commit", "_write")
        if self._open:
            if writes:
                leash.ask("inside", site, writes=self._writes)
            cursor: Any = super().execute(query, params, **options)
            if writes and cursor.rowcount > 0:
                self._writes += 1
                self._changed += cursor.rowcount
            return cursor
        leash.ask("write" if writes else "read", site)
        cursor = super().execute(query, params, **options)
        if writes:
            leash.ask("wrote", site, changed=cursor.rowcount)
        return cursor

    @contextlib.contextmanager
    def transaction(self, *args: Any, **options: Any) -> Generator[Any]:
        site, _ = _site("__enter__")
        leash.ask("write", site)
        self._open, self._writes, self._changed = True, 0, 0
        try:
            with super().transaction(*args, **options) as transaction:
                # In PostgreSQL now() stands still for the whole transaction. SET is not a query,
                # so the program's own first statement still comes first.
                super().execute(f"set local chaos.now = '{leash.now}'".encode())
                yield transaction
                leash.ask("commit", site, writes=self._writes)
            changed = self._changed
        finally:
            self._open = False
        leash.ask("wrote", site, changed=changed)


def _connect(conninfo: str = "", **options: Any) -> Connection:
    connection = Connection.connect(conninfo, **options)
    leash.ask("connected", backend=connection.info.backend_pid)
    return connection


# --- The object store ------------------------------------------------------------------------

_CLASSES = {
    "points": "shard", "titles": "shard", "country": "shard", "index": "index",
    "hour-points": "hour shard", "hour-titles": "hour shard", "hour-country": "hour shard",
    "hour-index": "hour index", "unit-manifest": "hour manifest", "hour-manifest": "hour manifest",
    "manifest": "manifest",
}  # fmt: skip


def _object(key: str) -> str:
    """What is being written, in a few words. A repair's lake files are told from tier 1's."""
    site, frame = _site("put", "_write", "put_pointer_if", "_keep")
    if key == "cdn/now.json":
        return "put now.json"
    for prefix, name in (("raw/", "zip"), ("lake/display/", "display file"),
                         ("lake/facts/", "facts file"), ("cdn/journal/", "journal")):  # fmt: skip
        if key.startswith(prefix):
            return f"put {name}{' again' if site.startswith('aside.') else ''}"
    return "put " + _CLASSES[frame.f_locals["put"].kind]


class _Os:
    """`os`, as `worker.store` sees it: the rename that makes an object exist asks first."""

    def __init__(self, root: Path) -> None:
        self._root = root

    def __getattr__(self, name: str) -> Any:
        return getattr(os, name)

    def replace(self, partial: str, target: Path) -> None:
        key = target.relative_to(self._root).as_posix()
        name = _object(key)
        leash.ask("write", name, key=key, file=True)  # the bytes are in a file beside it
        os.replace(partial, target)
        leash.ask("wrote", name, key=key, changed=1)


# --- GDELT -----------------------------------------------------------------------------------


class _Local(urllib.request.HTTPSHandler):
    """Opens GDELT's address on a local port."""

    def __init__(self, port: int) -> None:
        super().__init__()
        self._port = port

    def https_open(self, req: urllib.request.Request) -> http.client.HTTPResponse:
        def local(_host: str, **options: Any) -> http.client.HTTPConnection:
            return http.client.HTTPConnection("127.0.0.1", self._port, timeout=options["timeout"])

        return self.do_open(local, req)  # pyright: ignore[reportArgumentType]


# --- Sleep -----------------------------------------------------------------------------------


class _Event(threading.Event):
    def wait(self, timeout: float | None = None) -> bool:
        if not self.is_set():
            leash.ask("sleep", seconds=timeout)
        return self.is_set()


def _prepare(mutant: str) -> Any:
    """Import the pipeline and put the leash on it. Returns `worker.__main__`."""
    if mutant != "none":
        mutants.install(mutant)
    psycopg.connect = _connect  # pyright: ignore[reportAttributeAccessIssue]

    program: Any = importlib.import_module("worker.__main__")
    from worker import feed, store

    the_store: Any = store
    for name in ("poller", "publisher", "ledger.aside", "ledger.tier1"):
        importlib.import_module(f"worker.{name}")  # now, so that a new process starts at once
    root = Path(os.environ["GL_STORE_DIR"])
    program.threading = SimpleNamespace(Event=_Event)
    the_store.os = _Os(root)
    replace_pointer = store.FolderStore.put_pointer_if

    def put_pointer_if(self: store.FolderStore, data: bytes, etag: str | None) -> Any:
        # The request is on its way: a frozen publisher's lands when it wakes.
        leash.ask("write", "put now.json", key=store.POINTER_KEY, request=True)
        return replace_pointer(self, data, etag)

    store.FolderStore.put_pointer_if = put_pointer_if  # pyright: ignore[reportAttributeAccessIssue]
    feed.OPENER = urllib.request.build_opener(
        feed._NoRedirect,  # pyright: ignore[reportPrivateUsage]
        _Local(int(os.environ["GL_CHAOS_PORT"])),
    )
    return program


def _be(program: Any, role: str, fd: int, log: str) -> int:
    """In the new process: become `python -m worker <role>`."""
    global leash
    out = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
    os.dup2(out, 1)
    os.dup2(out, 2)
    os.setsid()
    faulthandler.register(signal.SIGUSR1)  # says where it hangs, if it does
    leash = Leash(fd)
    status: int = program.main([role])
    return status


def main() -> None:
    """The parent of every process of a run. It imports the pipeline once and forks, because a
    fresh interpreter takes a second and a run kills hundreds. It never opens a connection or a
    file of the store itself, so a child shares nothing with it but code.

    Requests come one per line on its socket: `start` (a role, a log, and the child's own socket
    with it), `reap` (wait for the end of a child), `stopped` (wait until SIGSTOP has worked).
    """
    line = socket.socket(fileno=int(os.environ["GL_CHAOS_FD"]))
    program = _prepare(sys.argv[1])
    line.sendall(b"ready")
    while True:
        message, fds, _, _ = socket.recv_fds(line, 4096, 1)
        if not message:
            return
        request = json.loads(message)
        if request["do"] == "start":
            pid = os.fork()
            if pid == 0:
                line.close()
                status = 1
                try:
                    status = _be(program, request["role"], fds[0], request["log"])
                except BaseException:
                    traceback.print_exc()
                finally:
                    sys.stdout.flush()
                    sys.stderr.flush()
                    os._exit(status)
            os.close(fds[0])
            answer = pid
        elif request["do"] == "reap":
            answer = os.waitstatus_to_exitcode(os.waitpid(request["pid"], 0)[1])
        else:
            answer = os.waitpid(request["pid"], os.WUNTRACED)[0]
        line.sendall(str(answer).encode())


if __name__ == "__main__":
    main()
