"""A process whose database session is gone must end, whichever loop it runs.

Compose starts a process again only when it ends. One that caught the error and went on would log it
for ever after a restart of PostgreSQL, and no news would arrive.
"""

import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import psycopg
import pytest
from worker import __main__ as program
from worker import poller, publisher
from worker.store import FolderStore


class _Stop(threading.Event):
    """The loops' own event. It says when a loop has gone round once, and shortens every sleep."""

    def __init__(self) -> None:
        super().__init__()
        self.round = threading.Event()

    def wait(self, timeout: float | None = None) -> bool:
        self.round.set()
        return super().wait(0.05)


def _no_feed(*_: object, **__: object) -> bytes:
    return b""  # a poll asks the ledger first, and then refuses this and tries again


@pytest.mark.parametrize("role", ["poll", "work", "publish"])
def test_a_process_ends_when_its_session_does(
    role: str,
    admin: psycopg.Connection[Any],
    connect: Callable[[], psycopg.Connection[Any]],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    conn, store, stop = connect(), FolderStore(tmp_path), _Stop()
    monkeypatch.setattr(program, "connect", lambda _dsn: conn)  # pyright: ignore[reportUnknownLambdaType, reportUnknownArgumentType]
    loops: dict[str, Callable[[], object]] = {
        "poll": lambda: poller.run(conn, stop, _no_feed),
        "work": lambda: program._work("", store, stop),  # pyright: ignore[reportPrivateUsage]
        "publish": lambda: publisher.serve(conn, store, stop),
    }
    ends: list[object] = []

    def body() -> None:
        try:
            ends.append(loops[role]())
        except Exception as error:
            ends.append(error)

    thread = threading.Thread(target=body, daemon=True)
    thread.start()
    try:
        assert stop.round.wait(10) and thread.is_alive(), ends
        admin.execute("select pg_terminate_backend(%s)", (conn.info.backend_pid,))
        thread.join(10)
        assert not thread.is_alive(), f"the {role} loop goes on without its session"
    finally:
        stop.set()
        thread.join(10)
    # The error leaves the loop, so the process ends with status 1 and not as if it had been asked.
    assert isinstance(ends[0], psycopg.OperationalError) and conn.broken
