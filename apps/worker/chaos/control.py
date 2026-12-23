"""The harness's hand on the pipeline: real processes, let go one step at a time.

A run starts pollers, workers and a publisher as processes of their own (`child.py`). Each stops
before and after every lasting effect and waits for an answer, so exactly one of them does
something at any time, and which one is drawn from the run's seed. That is what makes a run
repeatable: the same seed gives the same order, the same faults and the same trace.

**The faults** are real signals. `SIGKILL` ends a process where it stands, PostgreSQL rolls its open
transaction back, and a new process starts some seconds later. `SIGSTOP` holds a worker until its
lease has run out and another worker has its file; then `SIGCONT` lets it go on with what it was
about to write. A publisher that is held keeps its lock, so a second one must refuse to run; then
its connection is cut, as a dead network would, the second one takes over, and the first wakes.
Workers and pollers lose their connection too, as they do when PostgreSQL restarts.

**Who has to stop.** Compose starts a process again only when it ends. So one without its session
must end by itself with status 1, and a second publisher with status 3, both within five minutes
of the run's time.

**Time** is a row in the database, which the worker's `now()` reads. It moves when every process
sleeps, straight to the next moment at which one of them has something to do, so a day takes a
minute or two. A worker that would have woken 40 times to find nothing is woken once.

**Which faults are allowed when.** Two runs can only be equal byte for byte if every file makes the
hourly compaction that it made in the clean run. A file that misses it is published all the same, in
a file of its own. So the harness draws a fault only while the file can still be in time
(`_can_lose`), and leaves the publisher alone in the minutes before the hourly cut. With
`outage=True` it does neither: whole roles go away for hours, and the runs are compared by their
rows instead of their bytes.
"""

import contextlib
import hashlib
import json
import os
import random
import select
import signal
import socket
import subprocess
import sys
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from io import BufferedRWPair
from pathlib import Path
from typing import Any

import psycopg
from worker.dataplane import floor_hour

from apps.worker.chaos import places
from apps.worker.chaos.child import UNLISTED
from apps.worker.chaos.places import Place
from apps.worker.chaos.verdict import Auditor, Final, Key, read_site, read_tables
from apps.worker.chaos.world import START, Kind, Server, World

__all__ = ["Options", "Result", "Run", "Stuck", "run_one"]

ROOT = Path(__file__).resolve().parents[3]
MINUTE = timedelta(minutes=1)
LEASE = timedelta(minutes=5)
PATIENCE = timedelta(minutes=5)  # how long a process that has to end may go on, in the run's time
BROKEN, LOCKED = (
    1,
    3,
)  # the exit statuses of a process without its session, and of a second publisher
REAL_SECONDS = 60.0  # how long a process may take for one step before the harness gives up

SCHEMA = """
create schema chaos;
create table chaos.clock (at timestamptz not null);
insert into chaos.clock values (%(start)s);
create function chaos.now() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('chaos.now', true), '')::timestamptz,
                  (select at from chaos.clock)) $$;
create table chaos.audit (
  id bigint generated always as identity, writer int, what text, before jsonb, after jsonb);
create function chaos.record() returns trigger language plpgsql security definer as $$
begin
  insert into chaos.audit (writer, what, before, after)
  values (pg_backend_pid(), tg_table_name,
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return null;
end $$;
create trigger chaos_record after insert or update on ingest.interval
  for each row execute function chaos.record();
create trigger chaos_record after insert or update on ingest.publish_pass
  for each row execute function chaos.record();
grant usage on schema chaos to worker;
grant select on chaos.clock to worker;
"""

_DUE = """
select min(greatest(next_attempt_at, coalesce(lease_until + interval '1 ms', next_attempt_at)))
  from ingest.interval
 where state in ('listed', 'fetched', 'verified') or aside_at is not null
"""
_READY = """
select min(case when exists (select from ingest.interval o
                              where o.stamp = i.stamp and o.stream <> i.stream
                                and o.state in ('loaded', 'published', 'gap', 'dead'))
                then i.loaded_at else i.loaded_at + interval '15 minutes' end)
  from ingest.interval i where i.state = 'loaded' and i.aside_at is null
"""


class Stuck(Exception):
    """The run cannot go on: a process hangs, or nothing will ever happen again."""


@dataclass(frozen=True)
class Options:
    seed: int = 0  # 0: the clean run
    mutant: str = "none"
    outage: bool = False
    pollers: int = 1
    workers: int = 1

    @staticmethod
    def chaos(seed: int, *, mutant: str = "none", outage: bool = False) -> "Options":
        return Options(seed, mutant, outage, pollers=2, workers=3)


@dataclass
class Result:
    options: Options
    final: Final | None
    violations: list[str]
    faults: Counter[str]
    seen: Counter[Place]
    killed: Counter[Place]
    frozen: Counter[Place]
    cut: Counter[Place]
    counts: Counter[str]
    trace: str  # the hash of everything that happened, in order
    steps: int
    seconds: float


@dataclass(eq=False)
class _Process:
    role: str
    name: str
    pid: int
    log: Path
    line: BufferedRWPair
    sock: socket.socket
    state: str = "waiting"  # waiting, running, blocked, asleep, frozen, gone
    at: dict[str, Any] = field(default_factory=dict[str, Any])
    last: str = "start"  # its last lasting effect
    backend: int = 0
    wake: datetime = START
    slept: datetime = START
    must_end: int | None = None  # it has to end by itself, with this exit status
    why: str = ""  # and what happened to it
    returns: bool = False  # and then it is started again

    def holds_pointer(self) -> bool:
        """True while it is inside the folder store's lock on now.json, held or not."""
        at = self.at
        return at.get("site") == "put now.json" and (at["at"] == "wrote" or "file" in at)

    def place(self) -> Place | None:
        """The place it stands at, or None if nothing lasting is at stake here."""
        at, site = self.at["at"], self.at["site"]
        if at == "write":
            return places.between(self.role, self.last, site)
        if at in ("inside", "commit") and self.at["writes"]:
            return (places.inside if at == "inside" else places.at_commit)(self.role, site)
        return None


class _Nursery:
    """The process that every other one is forked from, and that waits for them (`child.main`)."""

    def __init__(self, environment: dict[str, str], mutant: str, log: Path) -> None:
        self._line, theirs = socket.socketpair()
        with log.open("wb") as out:
            self._popen = subprocess.Popen(
                [sys.executable, "-m", "apps.worker.chaos.child", mutant],
                cwd=ROOT,
                env={**environment, "GL_CHAOS_FD": str(theirs.fileno())},
                pass_fds=[theirs.fileno()],
                stdin=subprocess.DEVNULL, stdout=out, stderr=out, start_new_session=True,
            )  # fmt: skip
        theirs.close()
        self._line.settimeout(REAL_SECONDS)
        if self._line.recv(16) != b"ready":
            raise Stuck(f"the pipeline did not start; see {log}")

    def _ask(self, request: dict[str, object], fds: tuple[int, ...] = ()) -> int:
        socket.send_fds(self._line, [json.dumps(request).encode()], fds)
        return int(self._line.recv(64))

    def start(self, role: str, log: Path) -> tuple[int, socket.socket]:
        ours, theirs = socket.socketpair()
        with theirs:
            request: dict[str, object] = {"do": "start", "role": role, "log": str(log)}
            return self._ask(request, (theirs.fileno(),)), ours

    def reap(self, pid: int) -> int:
        """Wait for the end of a process. Its exit status, or minus the signal that ended it."""
        return self._ask({"do": "reap", "pid": pid})

    def stopped(self, pid: int) -> None:
        self._ask({"do": "stopped", "pid": pid})

    def close(self) -> None:
        self._line.close()
        self._popen.wait(timeout=REAL_SECONDS)


class Run:
    """One run over one world, in a fresh database and an empty store."""

    def __init__(
        self,
        world: World,
        options: Options,
        *,
        admin_dsn: str,
        worker_dsn: str,
        folder: Path,
        say: Callable[[str], None] = lambda _: None,
    ) -> None:
        self.world, self.options, self.say = world, options, say
        self._rng = random.Random(f"run {options.seed}")
        self._store = folder / "store"
        self._logs = folder / "logs"
        self._store.mkdir(parents=True)
        self._logs.mkdir()
        self._folder = folder
        self._trace_file = (folder / "trace.txt").open("w", encoding="utf-8")
        self._trace = hashlib.sha256()
        self._admin = psycopg.connect(admin_dsn, autocommit=True, options="-c timezone=UTC")
        self.now = START - MINUTE
        world.renew()
        self._changes = world.changes()
        self._server = Server(world, lambda: self.now)
        name = self._admin.info.dbname
        self._admin.execute(SCHEMA.replace("%(start)s", f"'{self.now.isoformat()}'").encode())
        self._admin.execute(
            f'alter role worker in database "{name}" '
            "set search_path = chaos, pg_catalog, public".encode()
        )
        self.audit = Auditor(self._admin, self._store, world)
        environment = {
            "PATH": os.environ["PATH"],
            "PYTHONPATH": str(ROOT),
            "PYTHONDONTWRITEBYTECODE": "1",
            "GL_DATABASE_URL": worker_dsn,
            "GL_STORE_DIR": str(self._store),
            "GL_CHAOS_PORT": str(self._server.port),
        }
        self._nursery = _Nursery(environment, options.mutant, self._logs / "000-parent.txt")
        self._live: list[_Process] = []
        self._events: list[tuple[datetime, int, Callable[[], None]]] = []
        self._number = 0
        self._started = 0
        self.steps = 0
        self.faults: Counter[str] = Counter()
        self.seen: Counter[Place] = Counter()
        self.killed: Counter[Place] = Counter()
        self.frozen: Counter[Place] = Counter()
        self.cut: Counter[Place] = Counter()  # where the database ended a session
        self._recent: Counter[tuple[str, datetime]] = Counter()
        self._watching: dict[Key, Callable[[], None]] = {}  # frozen workers' files
        self._faulting = options.seed != 0
        self._pending: list[list[Any]] = []  # [steps left, what to do then]
        self._away: set[str] = set()  # roles that an outage keeps down

    # --- Processes ------------------------------------------------------------------------

    def _start(self, role: str, name: str) -> _Process:
        """A new process under `name`, as far as its connection, which no other can notice."""
        self._started += 1
        log = self._logs / f"{self._started:03}-{name}.txt"
        pid, sock = self._nursery.start(role, log)
        process = _Process(role, name, pid, log, sock.makefile("rwb"), sock)
        self._live.append(process)
        self._note(process, "starts")
        self._listen(process)
        return process

    def _listen(self, process: _Process) -> None:
        """Wait until the process says something, stops, or waits for another's lock."""
        if process.at.get("request") and any(p.holds_pointer() for p in self._live):
            # The folder store's own lock on now.json. PostgreSQL knows nothing of it, but who
            # holds it is known here, so there is nothing to wait and see.
            if process.state != "blocked":
                self.audit.counts["waits for the lock on now.json"] += 1
                self._note(process, "waits for now.json")
            process.state = "blocked"
            return
        deadline = time.monotonic() + REAL_SECONDS
        while True:
            if select.select([process.sock], [], [], 0.02)[0]:
                line = process.line.readline()
                if not line:
                    self._ended(process)
                    return
                process.at = json.loads(line)
                self._heard(process)
                return
            if process.backend:
                blocked = self._admin.execute(
                    "select cardinality(pg_blocking_pids(%s))", (process.backend,)
                ).fetchone()
                if blocked is not None and blocked[0]:
                    process.state = "blocked"
                    self.audit.counts["waits for another's row lock"] += 1
                    self._note(process, "waits for a lock")
                    return
            if time.monotonic() > deadline:
                raise Stuck(self._why(process))

    def _why(self, process: _Process) -> str:
        """All there is to say about a process that hangs: its last steps, stack and session."""
        os.kill(process.pid, signal.SIGUSR1)
        time.sleep(0.5)
        self._trace_file.flush()
        steps = (self._folder / "trace.txt").read_text().splitlines()[-15:]
        log = process.log.read_text().splitlines()[-40:]
        session = self._admin.execute(
            "select state, wait_event_type, wait_event, query from pg_stat_activity where pid = %s",
            (process.backend,),
        ).fetchone()
        return "\n".join([f"{process.name} does not answer", *steps, *log, str(session)])

    def _heard(self, process: _Process) -> None:
        at = process.at["at"]
        process.state = "waiting"
        if at == "connected":
            process.backend = process.at["backend"]
        elif at == "sleep":
            process.state = "asleep"
            process.slept = self.now
            process.wake = self.now + timedelta(seconds=process.at["seconds"])
        elif at == "wrote":
            self._wrote(process)
        if at not in ("read", "sleep"):
            self._note(process, at, process.at["site"], process.at.get("key", ""),
                       str(process.at.get("changed", "")))  # fmt: skip

    def _wrote(self, process: _Process) -> None:
        site, changed = process.at["site"], process.at["changed"]
        leases = site in ("fence.lease", "aside.lease")
        if changed:
            process.last = site
        elif process.role == "work" and not leases:
            process.last = "fenced"
            self.audit.counts["late commits refused"] += 1
        elif site == "fence.enlist":
            self.audit.counts["files inserted again, and ignored"] += 1
        rows = self.audit.after(process.backend, process.name, self.now)
        for key, row in rows:
            self._lose(key, row)
            leased = row["lease_token"] is not None and self.audit.holder(key) == process.backend
            if leased and key in self._watching:
                self._watching.pop(key)()
        self._listen_again()

    def _lose(self, key: Key, row: dict[str, Any]) -> None:
        """The store loses what this file's kind says it loses, once."""
        file = self.world.files[key]
        if file.lost_at is not None:
            return
        state = row["state"]
        if file.kind in (Kind.LAKE_LOST, Kind.ALL_LOST) and state == "loaded":
            lost = [row["parquet_key"]] + ([row["raw_key"]] if file.kind is Kind.ALL_LOST else [])
        elif file.kind in (Kind.ZIP_LOST, Kind.ZIP_GONE) and state == "verified":
            lost = [row["raw_key"]]
        else:
            return
        for name in lost:
            (self._store / name).unlink()
        file.lost_at = self.now
        self.faults["object lost by the store"] += len(lost)

    def _ended(self, process: _Process) -> None:
        """The process stopped by itself."""
        code = self._nursery.reap(process.pid)
        self._forget(process)
        self._note(process, "ends", str(code))
        if code == UNLISTED:
            raise Stuck(f"{process.name}: {process.log.read_text().splitlines()[-1]}")
        if process.must_end is not None:
            self.audit.counts[f"{process.role}: {process.why}, and ended with {code}"] += 1
            if code != process.must_end:
                self.audit.wrong(
                    f"{process.name} {process.why} and ended with {code}, not {process.must_end}"
                )
            if process.returns:
                self._later(self._rng.uniform(1, 10), lambda: self._restart(process))
        else:
            self.audit.wrong(f"{process.name} stopped by itself with exit status {code}")
            self._later(5, lambda: self._restart(process))

    def _forget(self, process: _Process) -> None:
        process.state = "gone"
        if process in self._live:
            self._live.remove(process)
        process.line.close()
        process.sock.close()
        if process.backend:
            self._until_gone(process.backend)
        self.audit.after(None, process.name, self.now)
        self._listen_again()

    def _listen_again(self) -> None:
        """Something was let go. Hear those who waited, for this or for something else."""
        for blocked in [p for p in self._live if p.state == "blocked"]:
            self._listen(blocked)

    def _until_gone(self, backend: int) -> None:
        deadline = time.monotonic() + REAL_SECONDS
        while self._admin.execute(
            "select 1 from pg_stat_activity where pid = %s", (backend,)
        ).fetchone():
            if time.monotonic() > deadline:
                raise Stuck(f"PostgreSQL keeps session {backend} of a dead process")
            time.sleep(0.002)

    def _restart(self, process: _Process) -> None:
        if process.role in self._away:
            self._later(60, lambda: self._restart(process))
        else:
            self._start(process.role, process.name)

    def _go(self, process: _Process) -> None:
        process.state = "running"
        process.line.write(json.dumps({"now": self.now.isoformat()}).encode() + b"\n")
        process.line.flush()
        held = process.holds_pointer()
        self._listen(process)
        if held and not process.holds_pointer():
            self._listen_again()

    # --- Faults ---------------------------------------------------------------------------

    def _kill(self, process: _Process) -> None:
        place = process.place()
        if place is not None:
            self.killed[place] += 1
        self.faults["SIGKILL"] += 1
        self._note(process, "KILL", str(place))
        self._put_down(process)
        self._later(self._rng.uniform(1, 10), lambda: self._restart(process))

    def _put_down(self, process: _Process) -> None:
        os.kill(process.pid, signal.SIGKILL)
        self._nursery.reap(process.pid)
        self._forget(process)

    def _cut(self, process: _Process, *, returns: bool) -> None:
        """The database ends its session, as a restart of PostgreSQL does. It goes on without."""
        place = process.place()
        if place is not None:
            self.cut[place] += 1
        self.faults["session cut"] += 1
        self._note(process, "CUT", str(place))
        self._admin.execute("select pg_terminate_backend(%s)", (process.backend,))
        self._until_gone(process.backend)
        process.must_end, process.why, process.returns = BROKEN, "lost its session", returns

    def _overdue(self, process: _Process) -> None:
        """It had to end by itself. If it is still there, that is a fault of the pipeline."""
        if process not in self._live:
            return
        self.audit.wrong(f"{process.name} {process.why} and still runs five minutes later")
        self._note(process, "PUT DOWN")
        self._put_down(process)
        if process.returns:
            self._later(self._rng.uniform(1, 10), lambda: self._restart(process))

    def _stop(self, process: _Process) -> None:
        place = process.place()
        if place is not None:
            self.frozen[place] += 1
        self.faults["SIGSTOP"] += 1
        self._note(process, "STOP", str(place))
        os.kill(process.pid, signal.SIGSTOP)
        self._nursery.stopped(process.pid)
        process.state = "frozen"

    def _wake(self, process: _Process) -> None:
        if process.state == "frozen":
            self._note(process, "CONT")
            os.kill(process.pid, signal.SIGCONT)
            process.state = "waiting"

    def _freeze(self, process: _Process) -> None:
        self._stop(process)
        if process.role == "publish":
            self._take_over(process)
            return
        held = self.audit.held_by(process.backend) if process.role == "work" else []
        if not held:
            self._later(self._rng.uniform(20, 400), lambda: self._wake(process))
            return
        # Past its lease, and until another worker has the file and is some steps into it.
        steps = self._rng.randrange(8)
        self._watching[held[0]] = lambda: self._after_steps(steps, lambda: self._wake(process))
        self._later(LEASE.total_seconds() * 2, lambda: self._wake(process))

    def _take_over(self, process: _Process) -> None:
        """A publisher is held. A second one must not run beside it. Then its connection dies."""

        def second() -> None:
            other = self._start("publish", "publisher-b")
            other.must_end, other.why = LOCKED, "found the lock taken"
            self._later(PATIENCE.total_seconds(), lambda: self._overdue(other))

        def wake() -> None:
            self._wake(process)
            self._later(PATIENCE.total_seconds(), lambda: self._overdue(process))

        def cut() -> None:
            self._cut(process, returns=False)
            self._start("publish", "publisher")
            delay = self._rng.choice([0, 0, 1, 40])
            steps = self._rng.randrange(60)
            self._later(delay, lambda: self._after_steps(steps, wake))

        self._later(2, second)
        self._later(self._rng.uniform(15, 45), cut)

    def _after_steps(self, steps: int, act: Callable[[], None]) -> None:
        self._pending.append([steps, act])

    def _later(self, seconds: float, act: Callable[[], None]) -> None:
        self._number += 1
        at = self.now + timedelta(seconds=round(seconds, 3))
        self._events.append((at, self._number, act))
        self._events.sort(key=lambda event: event[:2])

    def _can_lose(self, key: Key) -> bool:
        """True if this file is still in time for its hour after one more lost lease."""
        if self.options.outage:
            return True
        file = self.world.files[key]
        cut = floor_hour(key[1]) + timedelta(hours=1, minutes=15)
        if self.now > cut:  # late anyway, or a gap in the making: it only has to be finished
            return self.now < self.world.end - 20 * MINUTE or self.now > self.world.settled
        needed = LEASE + 3 * MINUTE
        others = [row for (_, stamp), row in self.audit.rows.items() if stamp == key[1]]
        if sum(row["state"] in ("loaded", "published", "gap", "dead") for row in others) == 0:
            needed += 16 * MINUTE  # it may have to wait for the other stream
        if file.answer(self.now) != file.data:
            needed += 16 * MINUTE  # and its next try may be that far away
        return self.now + needed <= cut

    def _fault(self, process: _Process) -> bool:
        """Draw a fault for the process that is about to go on. True if there was one."""
        if not self._faulting or process.must_end is not None or process.at["at"] == "wrote":
            return False
        place = process.place()
        if place is None:
            return False
        rng = self._rng
        quarter = (process.role, self.now - (self.now - START) % timedelta(minutes=15))
        # The first kill at a rare place is certain, also when there were faults enough already, or
        # when a held publisher and its successor are both there: that is when most of them come.
        rare = place in places.RARE and self.killed[place] == 0
        if self._recent[quarter] >= 3 and not self.options.outage and not rare:
            return False
        if process.role == "publish":
            closing = 8 <= self.now.minute < 15  # a compaction that comes late has other bytes
            if not self.options.outage and (closing or (self._doubled() and not rare)):
                return False
        elif process.role == "work" and not all(
            self._can_lose(key) for key in self.audit.held_by(process.backend)
        ):
            return False
        new = self.killed[place] == 0
        if rng.random() < (1.0 if rare else 0.5 if new else 0.012):
            self._recent[quarter] += 1
            self._kill(process)
            return True
        new = self.frozen[place] == 0
        if rng.random() < (0.25 if new else 0.012):
            if process.role != "work" and self.now > self.world.end:
                return False
            self._recent[quarter] += 1
            self._freeze(process)
            return True
        # A publisher loses its session in `_take_over`, while it is held.
        new = self.cut[place] == 0
        if process.role != "publish" and rng.random() < (0.25 if new else 0.012):
            self._recent[quarter] += 1
            self._cut(process, returns=True)
            self._later(PATIENCE.total_seconds(), lambda: self._overdue(process))
        return False  # and it goes on

    def _doubled(self) -> bool:
        """True while a held publisher and its successor are both there."""
        return sum(p.role == "publish" for p in self._live) > 1

    # --- Time -----------------------------------------------------------------------------

    def _set(self, now: datetime) -> None:
        if now > self.now:
            self.now = now
            self._admin.execute("update chaos.clock set at = %s", (now,))

    def _next(self, process: _Process) -> datetime | None:
        """When this sleeping process will next find something to do, on its own rhythm."""
        due: datetime | None = None
        if process.role == "poll":
            due = next((t for t in self._changes if t > process.slept), None)
        elif process.role == "work":
            row = self._admin.execute(_DUE).fetchone()
            due = row[0] if row else None
        else:
            row = self._admin.execute(_READY).fetchone()
            since = floor_hour(process.slept - 15 * MINUTE) + 15 * MINUTE
            times = [since + timedelta(hours=1)] + ([row[0]] if row and row[0] else [])
            repaired = self._admin.execute(
                "select max(repaired_at) from ingest.interval where state = 'published'"
            ).fetchone()
            if repaired and repaired[0] and repaired[0] >= process.slept - MINUTE:
                times.append(repaired[0])
            due = min(times)
        if due is None:
            return None
        period = timedelta(seconds=process.at["seconds"])
        if due <= process.wake:
            return process.wake
        return process.wake + -(-(due - process.wake) // period) * period

    def _pass_time(self, limit: datetime) -> bool:
        """Everybody sleeps. Go to the next moment at which something happens; False: none is
        left before `limit`."""
        wakes = {
            process: at
            for process in self._live
            if process.state == "asleep" and (at := self._next(process)) is not None
        }
        times = [*wakes.values(), *([self._events[0][0]] if self._events else [])]
        if not times or min(times) >= limit:
            self._set(limit)
            return False
        now = min(times)
        if self.options.seed and self._rng.random() < 0.6:  # several wake at almost one time
            now = max(at for at in times if at <= now + timedelta(seconds=2))
        self._set(max(now, self.now))
        for process, at in wakes.items():
            if at <= self.now:
                process.state = "waiting"
        return True

    # --- The run --------------------------------------------------------------------------

    def _note(self, process: _Process, *what: str) -> None:
        line = " ".join([f"{self.now:%d %H:%M:%S.%f}"[:-3], process.name, *what])
        self._trace.update(line.rstrip().encode() + b"\n")
        self._trace_file.write(line.rstrip() + "\n")

    def _until(self, limit: datetime, done: Callable[[], bool] = lambda: False) -> None:
        """Run until `limit`, or until `done()` when everybody sleeps."""
        while True:
            while self._events and self._events[0][0] <= self.now:
                self._events.pop(0)[2]()
            for pending in list(self._pending):
                pending[0] -= 1
                if pending[0] < 0:
                    self._pending.remove(pending)
                    pending[1]()
            able = [process for process in self._live if process.state == "waiting"]
            if not able:
                if self._pending:
                    self._pending[0][0] = 0
                    continue
                if done() or not self._pass_time(limit):
                    return
                continue
            process = able[0] if not self.options.seed else self._rng.choice(able)
            self.steps += 1
            if process.at["at"] != "wrote":
                place = process.place()
                if place is not None:
                    self.seen[place] += 1
                    if place not in places.PLACES and self.options.mutant == "none":
                        self.audit.wrong(f"{process.name} is at a place nobody listed: {place}")
            if self.options.seed and self._rng.random() < 0.03:
                self._set(self.now + timedelta(milliseconds=self._rng.randrange(100, 3000)))
            if not self._fault(process):
                self._go(process)

    def run(self) -> Result:
        began = time.monotonic()
        world, options = self.world, self.options
        try:
            for number in range(options.pollers):
                self._start("poll", f"poller-{number + 1}")
            for number in range(options.workers):
                self._start("work", f"worker-{number + 1}")
            self._start("publish", "publisher")
            if options.outage:
                self._plan_outages()
            self._until(world.end + 25 * MINUTE)
            self._faulting = False
            self._until(world.settled)
            site = self._read(lambda: read_site(self._store, world))
            # Nothing else happens for a week, as if the node had been off: then the files that
            # never came have been missing for 7 days, and one more try makes each of them a gap.
            self._faulting = options.seed != 0
            self._set(world.end + timedelta(days=7, hours=1))
            self._until(self.now + timedelta(hours=3), self._finished)
            self._faulting = False
            self._until(self.now + timedelta(hours=1), self._finished)
            tables = self._read(lambda: read_tables(self._admin, self._store, world))
            final = None if site is None or tables is None else Final(site, tables)
        finally:
            self._end()
        return Result(
            options, final, self.audit.violations, self.faults, self.seen, self.killed,
            self.frozen, self.cut, self.audit.counts, self._trace.hexdigest(), self.steps,
            time.monotonic() - began,
        )  # fmt: skip

    def _read[T](self, read: Callable[[], T]) -> T | None:
        try:
            return read()
        except (LookupError, OSError, ValueError, AssertionError) as error:
            self.audit.wrong(f"the end cannot be read: {type(error).__name__}: {error}")
            return None

    def _finished(self) -> bool:
        row = self._admin.execute(
            "select count(*) from ingest.interval where state in ('listed', 'fetched', 'verified',"
            " 'loaded') or aside_at is not null"
        ).fetchone()
        return row is not None and row[0] == 0 and not any(
            process.state in ("frozen", "blocked") or process.must_end is not None
            for process in self._live
        )  # fmt: skip

    def _plan_outages(self) -> None:
        """Whole roles go away, for as long as several hourly cuts."""
        hours = self.world.hours
        for role in self._rng.sample(["poll", "work", "publish"], 3):
            begin = self._rng.uniform(0.5, hours - 3) * 3600
            length = self._rng.uniform(0.4, 2.2) * 3600

            def away(role: str = role, length: float = length) -> None:
                self.faults[f"outage of every {role} process"] += 1
                self._away.add(role)
                for process in [p for p in self._live if p.role == role]:
                    if process.state in ("waiting", "asleep") and process.must_end is None:
                        self._kill(process)
                self._later(length, lambda: self._away.discard(role))

            self._later(begin, away)

    def _end(self) -> None:
        for process in self._live:
            with contextlib.suppress(ProcessLookupError):
                os.kill(process.pid, signal.SIGKILL)
            process.line.close()
            process.sock.close()
        self._nursery.close()
        self._server.close()
        self._admin.close()
        self._trace_file.close()


def run_one(
    shape: tuple[int, int, int], options: Options, port: int, database: str, folder: Path
) -> Result:
    """One run in a process of its own, for `__main__`, whose own functions a pool cannot find."""

    def dsn(role: str) -> str:
        return f"postgresql://{role}@127.0.0.1:{port}/{database}?gssencmode=disable"

    world = World(*shape)
    return Run(
        world, options, admin_dsn=dsn("postgres"), worker_dsn=dsn("worker"), folder=folder
    ).run()
