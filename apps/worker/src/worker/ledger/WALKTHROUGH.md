# The fenced ledger: walkthrough

Depth kernel #1 (`docs/design/p1.md` §7). This note explains the code in this folder, file by
file, and answers the questions of §7.8. It changes in the same pull request as the code, and
a change to either asks for the owner's line-by-line review.

## The claim

Every 15-minute file of both GDELT streams is processed **at least once**, and its effects land
**exactly once**, whatever the workers do: crash, run twice, or stop for longer than their lease
and wake up.

Two mechanisms carry it:

1. **The fence.** A lease writes a random token into the row. Every later write names that
   token in its `WHERE`. A worker whose lease has passed to another changes 0 rows.
2. **Idempotent effects.** Everything written outside the database goes to a key computed from
   the bytes written. Doing a step twice writes the same bytes to the same key.

## The files

| File | What is in it |
|---|---|
| `fence.py` | Every SQL statement of tier 1: enqueue, lease, and the fenced commits |
| `keys.py` | Object keys derived from content |
| `backoff.py` | How long a failed file waits |
| `tier1.py` | `walk`: one lease taking one file through fetch, verify and load |
| `publish.py` | The publisher: its lock, its pass number, the ready rule, `run_pass`, the commit that names the pass, and `set_aside` |
| `aside.py` | `mend`: one lease rebuilding the lake files of one file that was set aside |
| `journal.py` | `entry`: what a pass writes about itself outside the database. `replay`: a lost ledger, rebuilt from those entries |
| `spec/` | A small model of the protocol in TLA+, and the runs that check it. "The model", below |

Outside this folder, and not part of the kernel: `worker/poller.py` (enqueues files),
`worker/feed.py` (GDELT's listings, HTTP), `worker/lake.py` (the Parquet bytes),
`worker/store.py` (the object store), `worker/__main__.py` (the processes), and for the
publisher `worker/dataplane.py` (what a pass writes), `worker/shards.py` and
`worker/manifest.py` (the bytes of the shards and the JSON), `worker/cells.py` (H3 base cells)
and `worker/publisher.py` (the process that runs the passes). For a lost database:
`worker/backup.py` (the nightly file) and `worker/recovery.py` (which sources are tried, in one
transaction each).

## The row and its states

One row of `ingest.interval` is one file: `(stream, stamp)`. The row is also the job.

```mermaid
stateDiagram-v2
  [*] --> listed: enlist, by the poller
  listed --> fetched: to_fetched
  fetched --> verified: to_verified
  verified --> loaded: to_loaded
  listed --> listed: release, when the download failed or nothing is listed
  listed --> listed: enlist, when GDELT lists a waiting file late
  fetched --> listed: release, when the size or MD5 differs
  listed --> gap: to_gap, when it still fails 7 days after it was listed
  verified --> dead: to_dead, when it cannot be opened or over 10% of its lines fail
  verified --> loaded: to_aside, when it was checked and cannot be finished now. Set aside
  loaded --> published: publish.commit, by the newest pass, after its now.json
```

`loaded`, `gap` and `dead` end tier 1: the lease statement never picks them. `loaded →
published` is the publisher's (`publish.py`, below), and nothing moves a row out of
`published`.

A `loaded` or `published` row can also be **set aside** (`aside_at` is not null; a check constraint
allows it in those two states only). That is a mark beside the state, not a state: the row goes on
from where it was when the mark is cleared. A pass sets it on a file whose lake files are damaged, and
tier 1 on a file whose lake files it cannot make. Only the second kind has no `parquet_key`.

| Transition | Done first, outside the database | Written by the commit |
|---|---|---|
| `listed → fetched` | The zip is PUT under the MD5 of its own bytes | `raw_key`; the lease runs 5 more minutes |
| `fetched → verified` | The stored bytes have the listed size and MD5 | The lease runs 5 more minutes |
| `verified → loaded` | Both lake files are PUT | `parquet_key`, `rows`, `loaded_at`; the token is cleared |
| `verified → loaded`, set aside | Nothing | `loaded_at`, `aside_at`, `aside_reason`, the repair's count at 0; the token is cleared. `parquet_key` and `rows` stay empty |
| `listed → listed`, `fetched → listed` | Nothing | `next_attempt_at`, `last_error`; `raw_key` and the token are cleared |
| `listed → gap` | Nothing | `last_error`, and one `ingest.known_gap` row in the same transaction; the token is cleared |
| `verified → dead` | Nothing (the zip stays where it is) | `last_error`; the token is cleared |

## `fence.py`

**Connections.** A lease and a commit are each one statement, so one transaction. `to_gap` is
two statements, and `enlist` one insert per file, in one explicit transaction. That only works
if the connection is in autocommit mode, so each function refuses one that is not. A caller that needs more work in the same transaction (Phase
2's load will) opens it with `conn.transaction()` around its own statements and the commit.

**Time.** Every time in a statement is `coalesce(%(now)s::timestamptz, now())`: the database's
clock, so the workers' clocks do not matter. A test passes its own `now`. Production never does.

**`enlist`.** An insert, so a file already in the ledger is left as it is, whatever its state,
and the poller can list the same stamp any number of times. There is one exception, for a row
that was enqueued with no size and MD5 because no listing held its file yet:

```sql
on conflict (stream, stamp) do update
   set size = excluded.size, md5 = excluded.md5, next_attempt_at = excluded.next_attempt_at
 where interval.state = 'listed'
   and interval.lease_token is null            -- nobody holds the row
   and (interval.size is null or interval.md5 is null)
   and excluded.size is not null
   and excluded.md5 is not null
```

While the services run, this is the only write to an existing row of tier 1 that names no token. (The
other is `journal.replay`, which rebuilds a lost ledger. It rewrites rows in any state but
`published`, tokens included, in the recovery's one transaction. A worker that still held a lease then finds its token
gone.) This one is safe because it applies only where there is no token to name:

- **A listing never changes under a lease.** A worker checks its download against the size and
  MD5 its lease returned. While its token is in the row, this statement changes nothing, and that
  includes a lease that has run out: its worker may only be slow. The next lease replaces such a
  token and its release clears it, so the row is completed with a later batch.
- **If the two meet**, one waits for the other's row lock. The lease statement skips a locked
  row. This statement waits, and PostgreSQL then evaluates its `where` again on the new version
  of the row, where it sees the token.
- **It happens at most once.** A row that has a size and an MD5 keeps them.
- **It moves nothing else.** The state stays `listed`, `attempts` and `listed_at` stay, so the 7
  days still count from the first enqueue. `next_attempt_at` becomes now, because what was left
  of the backoff was a wait for this.
- A `gap` stays a gap.

`unlisted` reads the stamps that wait. The poller asks for them with every poll. When
`lastupdate` lists a file it has not seen, it reads the master list back as far as the oldest of
them. GDELT adds to that list with each batch, so there is nothing to find in between. One
Range read serves every waiting file and any jump. If that read fails, only a jump is held back:
the newest file is still enqueued.

**`lease`.** One statement:

```sql
update ingest.interval
   set lease_token = gen_random_uuid(),
       lease_until = now + interval '5 minutes',
       attempts    = attempts + 1
 where (stream, stamp) = (
         select stream, stamp
           from ingest.interval
          where state in ('listed', 'fetched', 'verified')
            and next_attempt_at <= now
            and (lease_until is null or lease_until < now)
          order by stamp desc, stream
          for update skip locked
          limit 1)
returning …, listed_at <= now - interval '7 days'
```

- The inner `select` finds the rows that are ready: in a state tier 1 works on, past their
  backoff, and not under a lease that is still running. It takes the newest, because the
  freshness target is about new files; a backlog drains behind the live edge. `, stream` only
  makes the order total, so that a test can say which row comes next.
- `for update` locks the chosen row until this statement's transaction ends. `skip locked` is
  explained below.
- The outer `update` writes a new random token, the time-out, and one more attempt.
- The last returned column is `overdue`: the file was listed 7 days ago or more. The database
  decides it, at lease time.

A lease on a row whose earlier lease ran out replaces the token. From that moment the earlier
holder can change nothing, whenever it wakes.

**The commit.** Every write a lease holder makes ends in the same three lines, `COMMIT_WHERE`:

```sql
 where (stream, stamp) = (%(stream)s, %(stamp)s)
   and lease_token = %(token)s        -- the fence
   and state = %(from)s               -- the expected state
```

`_commit` puts one of seven `set` clauses in front of it and returns whether exactly one row
changed. The seven are the transitions of the table above. `False` means the row was not touched:
either a newer lease exists, or the step had already been committed. The worker stops and does
not look for the reason. If its commit had landed after all, the row has moved on; if not, the
lease runs out and another worker repeats the step. Both are safe.

A lease that has run out but that nobody else has taken still commits. The fence is the token,
not the clock.

**`to_gap`** is the one commit with a second statement: the `known_gap` row. Both are in one
transaction, and the fenced `update` comes first, so a stale worker writes neither. One row is
written per file (`first_stamp = last_stamp`, `intervals = 1`). A run of missing files is a run
of such rows; nothing merges them, because that would be a write that depends on other rows.

## `keys.py`

- A raw zip goes to `raw/gdelt/{stream}/dt={date}/{md5 of the bytes that arrived}.zip`. The key
  is computed from what was downloaded, not from what was listed, so a bad download is stored
  under its own name and never over a good one.
- The two lake files go to `lake/facts/gkg/v1/dt={date}/{stream}-{stamp}-{hash}.parquet` and to
  the same name under `lake/display/gkg/v1/`. `{hash}` is one SHA-256 over the digests of both
  files (32 hex characters of it). So a change to either file renames both.
- **One column names two objects.** `parquet_key` stores the facts key. `keys.display_key` turns
  it into the display key. No schema change was needed.
- **The name also proves the content.** `keys.holds` computes the hash again from the bytes that
  were read. A file that was cut short, swapped or emptied is caught by its name, before Parquet
  gets to misread it.
- **A second name for the same content.** `lake_keys(…, copy=n)` puts `copy{n}-` before the hash.
  `free_keys` picks the name, for tier 1 and for a repair: the first of eight where each of the two
  objects is absent or already right. It depends only on what the store holds, so a worker that starts
  again after a crash comes to the same name. `holds` reads the hash at the end, so it proves a copy
  the same way.

## `backoff.py`

`delay(attempts)` is 30 seconds, doubling, capped at 15 minutes. `attempts` counts leases, so a
file that fails once waits 30 seconds and a file that has failed for an hour is asked for four
times an hour. These are proposed values, not measurements. A backoff is a release: the token
is cleared and `next_attempt_at` is set, so nothing sleeps while holding a lease.

## `tier1.py`

`walk` takes a lease and starts from whatever state the row is in. That is how a crash is
resumed: from the last commit, not from the start.

1. **`listed`.** Download the zip. PUT it under its own MD5, unless an object is there already. The
   store refuses to replace a damaged one, on every try, and the walk does not need it replaced: it
   has the bytes. Commit `fetched`.
2. **`fetched`.** If this walk did not download the zip itself, read it back from the store.
   Compare its size and MD5 with the listing. Equal: commit `verified`. Not equal, or not in
   the store: release to `listed` with backoff.
3. **`verified`.** If this walk did not check the zip itself, read it back and check it again: the
   store may have lost or damaged it since. If it did, download it again. If that fails, or GDELT now
   serves other bytes, `to_aside`. Then unzip and parse (`gdelt.parse_gkg`), build the two Parquet
   files, take a free name (`keys.free_keys`), PUT display, PUT facts. Commit `loaded`. With no free
   name left, `to_aside`.

Inside each step the order is always **effect, then commit**. The row never names an object
that was not written; an object can exist that no row names, which is harmless.

There is no lease renewal. A step has to end inside the 5 minutes its lease has left, so a
download is given 200 seconds in all (`worker.feed.TOTAL_SECONDS`) and then counts as failed.
Without that limit two workers could take turns outlasting their leases on one slow file, each
fencing the other out, and neither would ever commit.

`walk` is a generator. It yields after the lease, after the download, between two PUTs, and
just before every commit: the points where the world can change under it. `run_one` runs it
straight through. The property test holds several walks and decides which one moves.

What happens when something goes wrong (§7.6 of the design note, as built):

| Event | Outcome |
|---|---|
| The download fails: a 404 or any other status, a redirect, a time-out, or more than 200 seconds in all | `release` to `listed` with backoff |
| The file was enqueued with no size or MD5 | Not downloaded: there is nothing to verify it against. `release`, as above |
| The download's size or MD5 differs | It was stored under its own MD5; the row goes `fetched → listed` with backoff |
| Any of the three above, 7 days or more after the file was listed | `to_gap`. On that last try a download that does not match is not stored |
| The zip cannot be opened (not a zip, not exactly one file, damaged, anything else the zip reader refuses, or it would unpack to over 1 GiB) | `to_dead`, and a log line that starts `ALARM` |
| More than 10% of the non-blank lines fail the 27-column contract | `to_dead`, as above |
| 10% or fewer fail | The failing lines are left out and counted; the rest is loaded |
| A commit returns `False` | The walk ends with `FENCED` |
| The row is `verified`, and its zip is lost or damaged in the store | Downloaded again. If that fails, `to_aside`: `loaded` and set aside, and `aside.py` goes on with waits up to 6 hours |
| A damaged object has the name of a lake file | The good files get a second name. After eight damaged names, `to_aside` |
| Anything else raises | The worker logs it, the row stays, and the lease runs out |

**Broken lines.** Decided by the owner on 20 November 2026: quarantine and count the lines that
fail the contract, load the rest, and park a file only when it cannot be opened or more than 10%
of its non-blank lines fail. `too_broken` is that rule; 10% is a design value. The count of
quarantined lines is logged and is written into the facts file's metadata (`gl.parse`); the
ledger has no column for it. The lines themselves stay in the raw zip.

## Where this goes beyond the design note

Each of these is a choice made while building, small enough not to need a schema change, and
each has a test. They are listed so that the review can disagree with them.

1. The lease orders by `stamp desc, stream`, not by `stamp desc` alone.
2. A file with no listed size or MD5 is never downloaded. The poller enqueues such a file when a
   stamp it missed is not in the master list, and completes it when the list has it later. After
   7 days without a listing it becomes a gap.
3. On the last try of an overdue file, a download that does not match its listing is not stored.
4. A `fetched` row whose zip is not in the store is treated as a mismatch.
5. A `verified` row whose zip is lost or damaged is downloaded again, and set aside if that fails. It
   does not go back to `listed`: its listing was right, and after 7 days it would become a gap.
6. `known_gap` gets one row per file.
7. The alarm for a `dead` file is a log line until the deploy task gives it somewhere to go.
8. `overdue` is the file's age since it was listed, not a count of tries. A file listed 7 days
   ago that fails its next try becomes a gap, even if the workers were down for those 7 days and
   that try was its first.

The publisher's (task 11):

9. The fence is the pass number, in both statements of the commit, plus a newest-pass check
   and a conditional replacement of the observed public pointer, with a transaction-level lock (`SERIAL`) ordering numbers
   and commits. The design note gives the publisher an advisory lock; the lock is kept, as what
   decides who publishes, but safety does not rest on it.
10. A pass reads the ledger after it takes its number, as §7.5 orders the steps, and once
    before, to decide whether anything is due without burning a number.
11. A stamp is ready at once when the other stream is `gap`, `dead` or already `published`, not
    only when both are loaded or after 15 minutes.
12. An interval older than the window (the 24 closed hours before the hourly cut) is committed
    as `published` with no objects: no reader would reach them.
13. Each source hour has one scheduled seal at 15 past the following hour. The database time
    at which a pass took its number decides membership. A commit that crosses the cutoff
    cannot change an already exposed unit. Later arrivals keep separate immutable entries.

### Reconstructing the window after a cut, outage or upgrade

1. Read each published interval with the original pass's `started_at`. Join its source hour
   to the committed `objects.compaction_hour` receipts. An open unit is the source stamp and
   the streams of that stamp published under the same pass number.
2. Include eligible units in the preceding hour's scheduled compaction. Rebuild an older
   canonical hour only when a committed receipt shows a publisher reached its seal. A missed
   seal keeps the original indexed units through expiry. From first publication every v2
   unit has a separate title index in the existing v1 hourly format. Every entry names disjoint (stream, stamp) coverage.
3. Keep a pre-upgrade publisher's active entries by loading its last committed immutable pass
   manifest, its hourly manifest and the live hourly title indexes. Check content hashes,
   sequence and exact ledger coverage. Reuse those references unchanged. Missing metadata,
   changed coverage, or an unknown layout stops the pass before pointer replacement. Existing
   readers continue using v1 manifests. Reverting to the older writer can rewrite the window.
   During rollback, keep that writer stopped if the earlier write envelope is unacceptable.
4. Write the new manifest and conditionally expose its pointer as usual. Only a successful
   fenced commit persists `layout=2` and the scheduled source hour in the pass's JSON receipt.
   A burned pass number records neither. A previously exposed unfinished pass recovers through
   the same higher-numbered conditional publication as an ordinary crash.

### Why a delayed pointer stays fenced

A PostgreSQL session can die with an object request still travelling. Its replacement can
acquire the advisory lock, expose a later pass and finish the SQL commit before the delayed
request reaches storage. The origin must compare the *version* that the old pass observed.

| Where the old publisher stops | Recovery |
|---|---|
| Before its newest-pass check | A higher allocated number fences it before it sends the pointer. |
| After its check, before its request lands | The later pointer has a different ETag. The delayed conditional request fails and a fresh observation fences the old pass. A cold reader keeps the later manifest. |
| After its pointer lands, before SQL commit | The old SQL commit is fenced if a newer number exists. The newer pass may replace the visible, unfinished predecessor and publish the still-loaded intervals. |
| After the origin accepts its write but the acknowledgement is lost | An SDK retry may return 412. The pass can acknowledge its own identical visible bytes while still the newest. The SQL commit checks the number again. |

The publisher reads pointer bytes and ETag together from the origin after writing every
immutable dependency. It checks the public sequence and the newest number in the database.
It sends a create-only request for an absent pointer, otherwise it matches the exact ETag.
An object-store 412 triggers a fresh GET. A newer visible sequence fences the pass. A lower
sequence that advanced since the last observation allows another conditional attempt. Burned
numbers can produce gaps, so the observed predecessor need not be adjacent or have a finished
SQL row. A final observation can confirm an accepted request after the last allowed PUT.

The pass makes at most three conditional calls. Each has the existing SDK ceiling of three
network attempts. Its write record counts the attempts and submitted bytes the SDK reports,
including rejected preconditions. The write log also counts reported attempts ending in a
service error. An interrupted process or transport failure without response metadata can
leave incomplete local accounting. Reconcile hosted usage with provider request metrics.

An unrecognized pointer, missing strong validator, same sequence with different bytes,
nonadvancing conflict, or exhausted retry budget ends the pass before SQL commit.
A bucket lock (409), bad permissions, and transport errors also end the pass. The process
uses its usual retry schedule. Owner-approved hosted tests must confirm these R2 responses.

## Known limits

- **A journal chain broken on purpose or by an older release stays broken.** A release from before the
  journal publishes passes with no entry. A backup made after them starts a whole chain again.
- **A recovery forgets numbers that never became public.** A pass that took a number and died before
  `now.json` leaves no trace outside the database, so its number is used again. That is safe because
  its process died with the connection to that database, and a request it left in flight still has to
  match the pointer's ETag.
- **Takeover and restore.** P1 protects a single ledger with increasing pass numbers. The P2
  epoch still fences a restored or promoted ledger. Before changing between conditional and
  older unconditional publishers, stop writers and drain in-flight requests. The wire format
  of an existing v1 pointer, manifest references and SQL rows needs no migration. Reverting
  reopens the delayed-write risk.

- **A file that no source has any more stays out.** A damaged file is set aside and rebuilt
  (`aside.py`, below). If its stored zip is damaged too and GDELT no longer serves it, the repair is
  tried every 6 hours for ever and the interval stays out of the site.
- **More than eight damaged files stop publishing**, on purpose (`ASIDE_LIMIT`): that many at once
  is a broken store or a broken release.
- **Repeated failures can exhaust a write allowance.** A planned stamp costs at most 70
  healthy PUTs including raw and lake, and a scheduled compaction costs at most 63, the journal included in both. These
  leave room for two additional attempts under the plan's 72 and 65. A lost response,
  conditional refusal, crash or forced restart can spend more. The signed fixture replay in
  `tests/pg/replay_late_writes.py` counts every returned status at the origin. The receipts
  of finished SQL passes alone cannot count requests from processes that died. A long outage
  may return a partial point window under the render and transfer caps. An upgraded writer
  preserves any already oversized inline metadata from the old writer until its intervals expire.
- **The fence lives in one database.** A second publisher on another database (P2's promoted
  standby) has its own `publish_pass`, and the pass number fences nothing across the two. That is
  what P2's ledger epoch is for.

- **A listing that comes after 7 days is too late.** The file is a gap by then, and a gap is not
  reopened. The hourly reconciler of Phase 3 is the plan's own answer.
- **A wrong first listing is sticky.** If GDELT lists a file and then lists it again with another
  size or MD5, the row keeps the first. Every download then differs from it, and the file becomes
  a gap after 7 days. Only an empty listing is ever filled in.

## `publish.py`

One process publishes. It runs passes; a pass turns the `loaded` intervals that are ready into
the data plane under `cdn/` and then commits them as `published`.

**The lock decides who publishes; the pass number is the fence.** `lock` is
`pg_try_advisory_lock` on one fixed key, taken by the process on its own connection, for its
session. A second process gets `false` and exits (`worker/publisher.py`, status 3). If the
publisher dies, its connection goes and the lock with it.

The lock is not what makes publishing safe. Tier 1 is fenced by the row's token, but a
`loaded` row carries none: `to_loaded` cleared it. So the publisher's token is its pass
number. Both statements of its commit end in `PUBLISH_WHERE`:

```sql
   and %(seq)s = (select max(seq) from ingest.publish_pass)
```

A pass whose number is no longer the largest changes 0 rows, exactly as a stale lease token
does, and for the same reason: the check and the write are one statement. The ledger rule in
`AGENTS.md` says this in one clause.

One difference from tier 1 needs a second lock. Tier 1's check is on the row it writes: if
another transaction changes that row first, PostgreSQL waits for it and evaluates the `where`
again against the new version. The publisher's check reads another table, `publish_pass`, and a
statement reads another table as it was when the statement began: a number taken by another
session a moment later would not be seen. So `take_seq` and `commit` each take
`pg_advisory_xact_lock(SERIAL)` first, a lock held to the end of their transaction. A number
cannot be taken while a commit is checking, and a commit cannot check while a number is being
taken. `test_no_number_is_taken_while_a_commit_is_checking` holds the lock and shows `take_seq`
waiting for it.

That works only at READ COMMITTED, where each statement reads what was committed before it
began, so the statements after the lock see every number taken before the lock was granted.
At REPEATABLE READ every statement of a transaction reads the snapshot of its first one, which
here is taken before the wait. PostgreSQL's default is READ COMMITTED; both transactions state
it anyway, as their first statement, and `worker/db.py` makes it the session's default for
every worker connection. `test_the_fence_holds_on_a_connection_whose_default_is_repeatable_read`
sets the stricter level on the connection and shows the fence still refusing.

**A pass** (`run_pass`), step by step:

1. Look: is any interval ready, or has an hourly cut passed since this process last committed
   (`DataPlane.due`)? If not, return `IDLE`. No number is taken, so an idle publisher writes
   nothing to `publish_pass`.
2. `take_seq`: in one transaction, READ COMMITTED, `SERIAL`, then
   `insert … select coalesce(max(seq), 0) + 1 … returning seq`. The table is never deleted from (the worker role has no `delete`) and its
   primary key refuses a number twice, so a number is never taken again. A pass that dies after
   this has burned its number.
3. Read the ledger again, now that it has its number: `ready` and `published`. The order
   matters. Any commit that lands after this read comes from a pass that was the newest when it
   committed, so its number is larger than this one, and its own `now.json` comes after this
   pass's. Reading before taking the number would let a pass miss a commit and then write a
   `now.json` without it.
4. PUT every object `DataPlane.passing` gives, in its order: shards and compactions, title
   indexes, the hourly manifest, the pass manifest. `passing` is a generator, and the loop asks
   for the next object only once the last one is stored. That is what bounds the memory of a
   restarted publisher, which has the whole window to rebuild: one hour's rows and bytes are held
   at a time, never the day's. It also decides what a pass that dies here leaves in the planner:
   a key is remembered as written, and an hour as built, only after the store took the object.
   If the lake files of an interval are missing, are not the bytes their name was made from, or
   cannot be read, `passing` raises `Damaged` with that interval. The pass yields `DAMAGED`, calls
   `set_aside` and ends as `SET_ASIDE`; its number is burned. The process starts the next pass at
   once, and that one leaves the interval out. An error from the store itself is not caught here.
   Each object names only objects before it. Each key must end in the hash of its bytes (`is_content_key`); a key that
   does not is refused before anything is written. An object already in the store is not PUT
   again: `exists` is a HEAD, a PUT is a Class A write.
5. PUT the journal entry (`journal.entry`, below), and put its key into `now.json`'s bytes.
6. Read the pointer and ETag from one GET, check `is_newest`, then pause at `CHECKED`.
   Conditionally write `now.json` against that version. The test scheduler can hold a request
   here while a second publisher exposes and commits a later pass.
7. `commit`: in one transaction, READ COMMITTED, `SERIAL`, then the ready intervals become
   `published` with `seq` and `published_at`, and the pass row gets `manifest_key`,
   `finished_at` and `objects` (its PUTs by object class, its HEADs, the objects it skipped).
   If the first statement changes fewer rows than there are intervals, or the second changes no
   row, the transaction rolls back and the pass returns `FENCED`: a later pass exists, or an
   interval was no longer `loaded`.

**The ready rule** (`ready`): a `loaded` interval is ready when the other stream of its stamp
has finished one way or another (`loaded`, `published`, `gap` or `dead`), or when it has waited
`READY_WAIT`, 15 minutes, since it loaded. Two loaded streams of one stamp are ready together and
published as one unit; a late stream is published on its own in a later pass.

**`set_aside`** marks one row, in a transaction shaped like the commit: READ COMMITTED, `SERIAL`,
then one `update` that ends in `PUBLISH_WHERE`. So a pass that has been overtaken marks nothing. The
statement also names the `parquet_key` the pass read, so a mark cannot land on lake files that have
been replaced since. Then the order of numbers does the rest. A pass reads the ledger after it takes
its number, and the mark is only made while no later number exists, so every later pass sees it.

`ready` and `published` skip marked rows. `DataPlane.due` compares the window with what the last
committed pass showed, so an interval that comes back makes a pass due, even with nothing newly
loaded.

**What a crash leaves**, at each place a pass can die:

| Dies | `now.json` names | The intervals | The next pass |
|---|---|---|---|
| Before its number | the last pass's manifest | `loaded` | runs as if nothing happened |
| After its number, before `now.json` | the last pass's manifest, whose objects all exist | `loaded` | takes the next number; objects already PUT are found and skipped |
| Between `now.json` and the commit | this pass's manifest, whose objects all exist | `loaded` | publishes them again under the next number, with the same shard keys |
| After the commit | this pass's manifest | `published` | nothing to redo |

Everything a pass writes except `now.json` is stored under the hash of its bytes, and the same
ledger gives the same bytes (`worker/dataplane.py`). So a repeated pass writes the same objects
to the same keys, and a crashed pass's objects are garbage, not corruption.

## `aside.py`

`mend` is `walk`'s shape for one job: lease, effects, one fenced commit.

1. **Lease.** The same statement as tier 1's, over rows with `aside_at` set. Tier 1 leases only
   `listed`, `fetched` and `verified` rows and the mark is only allowed on `loaded` and `published`
   ones, so no row can be under both leases.
2. **The zip.** The stored one if it still has the listed size and MD5, otherwise a new download,
   held to the same check.
3. **Rebuild and PUT**, display first. Parsing and Parquet are deterministic, so the same release
   makes the same bytes. No object under `lake/` is ever replaced: the store refuses other bytes
   under a name it has (`store.write_once`), and the bucket lock planned for `lake/facts/` would
   too. So `keys.free_keys` picks the name: the usual one if the file was lost, `copy1`, `copy2` and
   so on if it was damaged. The commit stores that key. A damaged object stays where it is, and no row names it.
4. **Read back**, with the same check and the same reader as the publisher's. Without this step a
   file that no release can read would go aside and come back for ever, and each round would cost a
   pass.
5. **Commit.** `restore` clears the mark; `put_off` stores the reason and the next try. Both end in
   `REPAIR_WHERE`: the row, the token, and that it is still aside.

A repair never touches `state`, `seq` or `published_at`. A published interval that was away for a
while is still published once, under its first number.

A file that tier 1 set aside takes the same path. It has no lake files, so step 3 makes its first ones.
It counts towards `ASIDE_LIMIT` like any other.

| Dies | What is left | Next |
|---|---|---|
| Before a PUT | the mark and a lease | after 5 minutes another worker starts again |
| Between the PUTs, or before the commit | good objects, the mark and a lease | the same; the PUTs repeat with the same bytes |
| At a PUT the store refuses, because the file was damaged after the name was chosen | the mark and a lease | after 5 minutes the next repair chooses another name |
| After the commit | nothing | the next pass shows the interval |

## `journal.py`

The ledger is the only thing on the node that cannot be fetched or computed again, so each pass
leaves a copy of its part outside: the rows it publishes, its own row in `publish_pass`, and
`previous`, the key of the entry of the last pass that committed.

**Why the chain is the ledger's own history.** The entry is written after the pass took its number,
and it reads "the last committed pass" from the ledger then. No lower number can commit any more, and
if a higher one exists this pass will not move the pointer. So `previous` is right in every entry the
pointer ever names. A pass that dies between `now.json` and its commit is the interesting case. While
the pointer names it, the chain includes it, and a recovery then publishes its rows under its number,
which is what the public files say. Once a later pass exists, that one links past it, and it publishes
the same rows under the later number, which is what the ledger says.

**`replay`** walks from the pointer back to the ledger's last committed pass, or to the start, and
inserts each pass and its rows as it goes. It refuses (`Broken`) in every other case: an entry that is
missing or is not its hash, a chain that goes past the ledger's last pass without meeting it, a row
that an older pass has published already. The caller holds one transaction, so a refusal leaves
nothing behind. Entries are read one at a time, because without a backup there is one for every pass
since the first.

**`behind` and `lacks`** ask two questions. The guard asks `behind`: is there a pass that this ledger
never numbered? If so, it lost something. After a backup is loaded the question is `lacks`: is there a
pass that it has not finished? A backup made between `now.json` and the commit holds the pass's number
and not its rows. Asking `behind` there would skip the journal, and those rows would be published a
second time under another number.

**`agree`** is for the case with nothing to replay, when the backup already finished the pass that
`now.json` names. No chain is followed then, so nothing else would notice a backup of another history
with the same numbers. It compares that pass's manifest with the pointer's. A backup that is newer than
the pointer has that pass too, and is held to the same check.

**`relist`** then lists the holes, after a backup with nothing to replay too: every quarter hour
between the oldest and the newest known file of a stream that has no row and is not a known gap. The poller asks for stamps after the newest it knows, so
these would be lost. They are listed without size or checksum, and the poller completes such a row
when it next sees the listing (`fence.enlist`).

**What the replayed rows keep:** number, state, size, checksum, row count, keys, listing and load times,
and the pass's start, which decides which hourly compaction an interval belongs to. `published_at`
becomes the pass's own time, which is a moment earlier than the commit's. A file that was repaired
under a second name (`aside.py`) comes back under the first, damaged one: the journal was written
before the repair. The next publisher sets it aside once more, and the repair finds the good copy in
the store.

## The model

[`spec/lease.tla`](spec/lease.tla) describes the protocol in TLA+: the rows, the tokens, the pass
number and `now.json`, and nothing else. A checker called TLC then tries every order of events for
a few files, two workers and two publishers, with a fixed number of troubles that can come at any
moment. The property tests below run the real code through histories picked at random. The model
is not the code, but it leaves no order out, up to its bounds. ADR-0047 says why TLC.

**What it shows**, each under its name in the model:

| Property | In plain words |
|---|---|
| `NoIntervalIsCommittedTwice` | Within one ledger, a file becomes `published` at most once. A promotion (Phase 2) can lose the last moments of the old ledger, and what was published in them is published again by the new one |
| `NoIntervalIsLost` | Once things stop going wrong, every file GDELT lists ends `published`, or in `gap` or `dead`, which say why there is no file. A file that is set aside has not ended: it comes back |
| `StaleTokenNeverChangesARow` | A worker whose lease has passed to another changes nothing |
| `TheHolderFindsTheRowAsItLeftIt` | What that is for: a worker that holds the row's current token finds the row as it left it, because nobody else can have changed it |
| `StaleEpochNeverChangesARow` | After a promotion, nobody who began before it changes a row (Phase 2) |
| `OlderPassNeverWritesAfterANewer` | Once a newer pass has begun, an older one changes nothing in the ledger |
| `ThePointerNeverGoesBack` | An older pass never replaces the `now.json` of a newer one |
| `EveryPublishedFileIsShown` | A published file stays on the page. If its data turns out to be damaged it leaves, and it is back with the first page whose pass read the ledger after the repair |
| `ListingNeverChangesUnderALease` | The size and MD5 that a worker checks against stay as its lease returned them |

**What it cannot show.** A mistake in the SQL or the Python; anything beyond its bounds; and what
it leaves out: the objects in the store, the lengths of the waits, which ready file is first, the
limit of eight files set aside, the hourly files, the day after which a file leaves the page, and a
lost database with its journal.

**What it takes for granted.**

- `SERIAL`. A pass asks whether it is the newest and writes to the ledger in one step of the model.
  In the code, that lock is what makes it one step.
- That things stop going wrong. "Every file ends" is only true from then on. A file that goes wrong
  every time never ends: if the parser raises an error that the code does not expect, the row stays
  `verified`, and a worker tries it again every five minutes.
- That GDELT lists the file, and that a process that stops for ever is at some point killed. A
  publisher that hangs and is never killed keeps the publisher's lock, and then nobody publishes.

**A repaired file can come back, leave and come back again.** One pass reads the ledger before a file
is set aside, the next one while it is aside, and then the file is repaired. The first pass writes a
`now.json` with the file, the second one without it. That takes two publishers at once, which `LOCK`
prevents. The next pass shows the file again, and `DataPlane.due` asks for one, because the last page
did not show a file that is published.

**What rests on the publisher's lock, `LOCK`.** The model leaves it out on purpose and lets two
publishers overlap. Nothing bad happens then: no other property needs the lock. But that every file
ends does. An overlap counts as a trouble in the model, so it stops at some point. Without the lock,
two publishers could overtake each other for ever, and a loaded file would never be published.

**The runs that must fail.** Each file in `spec/` named after a missing rule takes that rule away,
and has to break the one property it is for: `no-token-check`, `no-pass-check`,
`no-pointer-check`, `read-before-number`, `list-again-resets`, `listing-under-a-lease`,
`lease-never-ends`, and the two about the epoch. `no-epoch-check` and `no-epoch-in-pointer` are today's rules with a promotion
added. They show what "The fence lives in one database" means: Phase 2 has to put the epoch into
every commit and into the comparison of `now.json` before a standby is ever promoted. Comparing
epochs when a process starts, which `worker/guard.py` does today, does not stop one that already
runs.

**Which function each action is.** `tests/unit/test_lease_model.py` fails when the model has an
action that is not here, when a function named here is gone, and when `fence.py`, `publish.py` or
`aside.py` gets a public function that is neither here nor on the test's list of what is left out.

| Action | Function | What happens |
|---|---|---|
| `List` | `fence.enlist` | The poller lists a file, again and again; a late size and MD5 go only into a free row |
| `Lease` | `fence.lease` | A worker takes a waiting file under a new token |
| `LeaseRepair` | `aside.lease` | The same for a file that is set aside |
| `LeaseRunsOut` | `fence.lease`, `aside.lease` | Their `where` lets others take the row once `lease_until` has passed. The holder does not notice |
| `ToFetched` | `fence.to_fetched` | The zip is stored |
| `ToVerified` | `fence.to_verified` | It is what GDELT listed |
| `ToLoaded` | `fence.to_loaded` | Its lake files are stored |
| `ToAside` | `fence.to_aside` | They cannot be made now: loaded, and set aside |
| `ToDead` | `fence.to_dead` | The file cannot be used |
| `Release` | `fence.release` | A failure: back to `listed`, for later |
| `ToGap` | `fence.to_gap` | A failure after seven days: given up |
| `Restore` | `aside.restore` | A repair worked |
| `PutOff` | `aside.put_off` | A repair failed: try again later |
| `WriteIsRefused` | `tier1.walk`, `aside.mend` | A commit changed 0 rows, so the worker stops |
| `WorkerDies` | none: the process ends | Its row keeps its token until the lease runs out |
| `TakeNumber` | `publish.take_seq` | A pass begins |
| `ReadLedger` | `publish.ready`, `publish.published` | It reads what its `now.json` will show: the files that are ready, and all that are published by now |
| `SetAside` | `publish.set_aside` | It finds damaged lake files and marks the row |
| `CheckPointer` | `publish.is_newest`, `publish._expose` | It reads `now.json`, and asks whether it is still the newest. If it finds the one it wrote itself, it goes on to the commit |
| `PutPointer` | `publish._expose` | `now.json` is replaced, if it is still the one that was read |
| `AnswerIsLost` | `publish._expose` | `now.json` is replaced, but the store's answer is lost, so the pass reads it again |
| `Publish` | `publish.commit` | All files of the pass become `published`, or none |
| `PassIsRefused` | `publish.run_pass` | The pass is no longer the newest, or a row has changed, so it stops |
| `PublisherDies` | none: the process ends | Its number is burned |
| `StartOnPromoted` | not built (Phase 2) | After a promotion, the publisher is started beside the new database. `guard.main` compares epochs then, and only then |
| `Replicate` | not built (Phase 2) | The standby receives what the ledger has |
| `Promote` | not built (Phase 2) | The standby becomes the ledger, under the next epoch |

## The questions of §7.8

**Why is a time-out not a fence?** `lease_until` tells *other* workers when they may take the
row. It cannot tell the holder anything, because a paused worker does not know it was paused.
It wakes in the middle of a step, six minutes late, and carries on. Checking the clock first
would not help: it can pause again between the check and the write. Only the database, at the
moment of the write, knows whose row it is.

**Why is the token check in the same statement as the write?** Because "check, then write" has
a moment between the two. One `update … where lease_token = …` has none: PostgreSQL locks the
row, evaluates the `where` against the row as it is now, and writes, as one act. If another
transaction is changing the row at that instant, the update waits for it and then evaluates the
`where` again, against the result. `test_a_stale_commit_that_waits_for_the_new_lease_is_rejected_when_it_resumes`
shows exactly that.

**What does `SKIP LOCKED` do, and what does it not promise?** It makes a lease statement pass
over a row that another transaction has locked at this instant, instead of waiting for it. So
two workers that ask at the same moment get two different rows, and neither waits. If the first
transaction commits just before the second reaches the row, the second sees the row's new
version, `lease_until` is now in the future, and it passes over it for that reason. It does not
promise:

- anything once the first transaction has committed. The row lock lasts for one statement.
  After that, `lease_until` keeps other workers away and the token stops the old holder;
- order. "Newest first" is best effort: a worker that skips a locked row takes an older one;
- that work is found. A statement that meets only locked rows returns nothing, and the worker
  asks again two seconds later;
- fairness between workers.

**Why are effects keyed by content?** Because a worker that loses its lease has usually already
written something. It cannot be stopped from doing so, and nothing can be rolled back in an
object store. With content keys it does not matter: the step is deterministic, so the loser
wrote the same bytes to the same key as the winner. If the two ran different code, the loser's
bytes went to a different key that no row names: garbage, not corruption. The ledger row names
the key that counts.

**Why does `now.json` go last?** It is the only object that is written over; everything else
is new under a new key. A reader starts from it and follows what it names. Written last, it
only ever names objects that exist, so a crash anywhere before it leaves readers on the last
complete pass, and a crash after it leaves them on this pass, also complete. The commit comes
after it because the ledger must never say `published` about something no reader can reach.
`test_now_json_is_the_last_put_and_what_it_names_is_already_there` checks the order, and the
property test's invariant 5d checks it after every step of every history.

**What is a burned `seq`?** A pass takes its number in a transaction of its own, before it
writes anything (`take_seq`). If the pass dies, the number stays taken and unfinished in
`publish_pass`: it is burned. The next pass takes the number after it, so `seq` has gaps and
never repeats or goes back. That is what lets the browser ignore any `now.json` whose `seq` is
not above the last one it saw. `test_a_burned_seq_is_never_taken_again` burns one and checks
the next pass.

**What would the tests miss?**

- Anything outside the model. A file that GDELT publishes wrong, and a parse that is wrong the
  same way every time: two workers then agree on the wrong bytes.
- An object store that does not behave like the test's dict: a PUT that is not all-or-nothing,
  a stale origin GET, or a non-atomic conditional replace. The SDK test uses a signed loopback
  origin. Hosted R2 acceptance is still open.
- Concurrency inside one statement. The histories step whole statements, one at a time. Row
  locks and the re-evaluated `where` are covered by a handful of tests with two connections and
  threads, not by a thousand histories.
- The database's own failures: a restart in the middle of a commit, or its clock stepping back.
- Two databases. A promoted standby and a revived old primary are Phase 2's problem, and the
  ledger epoch is its answer. Only the model has them.
- Size. A history has three workers, two streams and three stamps.
- Whether amd64 and arm64 write the same Parquet bytes (ADR-0010), or the same Arrow bytes:
  the shards round a sine and a cosine, and a last-bit difference between two machines' maths
  libraries could move a point by one quantization step and change a shard's key.
- An object store that loses an object. The publisher asks `exists` and skips what it finds; it
  never reads an object back to check it.

## The tests

| Where | What |
|---|---|
| `apps/worker/tests/unit/` | No database, no network; part of `mise run check`. Stamps and file names, the listing parsers, what one poll enqueues, the backoff schedule, the keys, the broken-lines rule and the zip checks, the folder store, and that the same rows give the same Parquet bytes |
| `tests/pg/test_fence.py` | Each statement against PostgreSQL 18: two connections never lease the same row (also eight at once); a stale token or a wrong state changes 0 rows, for every commit; release with backoff; gap after 7 days with its `known_gap` row |
| `tests/pg/test_tier1.py` | Whole walks: no faults, 404, mismatch, a death at each point, a pause past the lease at each point, gap, broken lines, dead; a stored zip or lake file that the store lost or damaged, with and without GDELT to ask again |
| `tests/pg/test_poller.py` | The poller against the database, with GDELT as a dict |
| `tests/pg/test_histories.py` | The property test, below |
| `tests/pg/test_publish.py` | The publisher against PostgreSQL 18: the lock, a burned `seq`, `SERIAL`, the ready rule, `now.json` last, a crash between `now.json` and the commit, the fence before `now.json` and in the commit, a delayed conditional pointer that lands after a higher pass, rolling upgrades and missed seals, a key that is not its hash, the hourly cut, a late stream, the process's exit statuses |
| `tests/pg/test_aside.py` | A damaged file, new or already published: left out, rebuilt from the stored zip or from GDELT, and shown again under the same objects; the limit; a repair that fails, that outlives its lease, or whose store loses the result; a file damaged again and again, with no object replaced |
| `tests/pg/test_recovery.py` | A database that was lost, through the role guard as a process: an older backup and the journal, a backup made just before a commit, a damaged newest backup, no backup, an older copy, another history, a broken chain |
| `tests/pg/test_publish_histories.py` | The publisher's property test, below |
| `spec/check.py`, on GitHub's machines | The model, above: the job `lease-model` of every pull request |

The tests under `tests/pg/` need Docker and run with `mise run test` or `mise run test:ledger`.
They use the container harness of the SQL tests (`db/tests/pg`), loaded by path.

**The property test.** Hypothesis generates 1,000 histories. A history lists files (and lists
them again), starts workers, steps them, kills them and moves the clock, in any order. What
GDELT serves for a file is fixed by the file's kind: good, late, garbled at first, broken,
missing, always wrong, or enqueued with no listing. So every file has one right ending. After
every step, and again once a clean worker has finished everything a week later, it checks:

1. Every listed file ends in exactly one terminal state, the right one for its kind, and a
   finished row is never leased and never changes.
2. The successful commits of a file form one chain: each starts from the state the one before
   left. The design note says "exactly one successful commit per transition"; with retries a
   file can go `listed → fetched → listed → fetched`, so the chain is the form that holds.
3. A commit whose token is not the row's current token never succeeds. And the other way
   round: a commit with the current token and the expected state is never rejected.
4. The store holds what one worker with no faults would have written, key for key and byte for
   byte, plus at most the downloads that differed from their listing, each under its own MD5.
   No key is ever written twice with different bytes. What the store itself harmed is excused.
5. The store may lose or damage any object of an unfinished file, and GDELT may stop serving the file
   until the end. It still ends as in 1, with lake files that prove their name, and nothing stays
   aside. One exception: a broken file that was set aside before anyone had parsed it stays aside,
   and its reason says that its lines fail.

It also checks that every lease went to the newest row that was ready.

One kind of file is enqueued with no listing and given one when it is listed again. The history
decides when that happens, so it falls before, during and after leases, dead ones included, and
after the gap. The model knows which of those completes the row. After every step each row must
hold exactly the listing it was given, and a commit under the current token must see the same
listing as its lease did.

**The publisher's property test** generates 300 histories (`GL_PUBLISH_HISTORIES`). A history
loads intervals, ends some streams as `gap` or `dead`, moves the clock across the ready wait and
the hourly cut, starts publishers, steps their passes, holds a request after the newest-pass check or before SQL commit,
kills publishers anywhere, between `now.json` and the commit included, and lets a PUT fail in a
process that then goes on with what it remembers. It also loses and damages lake files, of new and
of published intervals, and runs repairs step by step beside the publishers, some abandoned half
way. It makes backups, and it loses the whole database with every publisher on it, then rebuilds it
from the newest backup or from the journal alone and goes on. Proper publishers take
the lock, and a second one must be refused while the first lives. Rogue publishers skip the
lock, as a bug or a second process with another key would: the pass number has to make them
harmless. After every step it checks invariant 5 of the design note and what follows from it:

- 5a. `now.json`'s `seq` never goes down.
- 5b. A published interval stays published, under the `seq` its commit gave it.
- 5c. A commit succeeds only while its pass is the newest, and a commit that fails changes
  nothing. The same holds for setting a file aside.
- 5d. Everything `now.json` reaches is in the store; every object was written after everything
  it names; every key is the hash of its bytes, and no key is given other bytes.
- 5e. Every published interval in the window is reachable from `now.json` through two
  manifests, and nothing that was never loaded is. The exceptions are rows that are set aside, and
  rows repaired so recently that no pass has committed since.
- 5f. Every published interval names a pass that finished.
- 5g. A rebuilt ledger has every published interval, with the same number and columns; a file repaired
  under a second name may be back under its first. The only ones it may add are those of the pass that `now.json` names. Every file between the oldest and the newest
  that it does not have as published is there to be fetched again.

At the end one clean publisher and one clean repairer finish everything: nothing is aside, every loaded interval must be published
exactly once, and a fresh publisher given the final ledger must write the same pass manifest and
the same `now.json`, byte for byte: the data plane is a function of the ledger.

Its run that must fail removes `PUBLISH_WHERE` from the commit. Hypothesis finds a violation of
5c and shrinks it to a history of about ten steps with the same plot each time: an interval is
loaded and becomes ready; one publisher runs its pass up to its commit (pass 1); another
publisher, rogue or proper, runs a pass up to its own commit (pass 2) and dies there; the first
one commits pass 1. With the fence, that commit changes 0 rows. A separate negative control
uses the same history operations and disables the store comparison. It holds pass 1 after its
check, finishes pass 2 and then delivers the delayed request. Invariant 5a detects the rewind.

**The run that must fail.** The last test removes the fence line from `COMMIT_WHERE` and runs
the same histories. They fail on invariant 3, and Hypothesis shrinks the failure to a history
like this one: a file is listed; a worker leases it, downloads it and stores it; the clock moves
six minutes; a second worker leases the same row; the first worker commits `listed → fetched`.
With the fence, that commit changes 0 rows.

## Try it

```bash
mise run test:ledger
```

```bash
GL_LEDGER_HISTORIES=100 mise run test:ledger
```

Against live GDELT, with a PostgreSQL 18 prepared as `db/README.md` describes (`db/roles.sql`,
then `dbmate up`) and a folder outside the repository as the store:

```bash
GL_DATABASE_URL=postgresql://worker@127.0.0.1:5432/globalens GL_STORE_DIR=/somewhere/store uv run python -m worker poll
```

```bash
GL_DATABASE_URL=postgresql://worker@127.0.0.1:5432/globalens GL_STORE_DIR=/somewhere/store uv run python -m worker work
```

```bash
GL_DATABASE_URL=postgresql://worker@127.0.0.1:5432/globalens GL_STORE_DIR=/somewhere/store uv run python apps/worker/tools/frozen_worker.py --seconds 330
```

```bash
GL_DATABASE_URL=postgresql://worker@127.0.0.1:5432/globalens GL_STORE_DIR=/somewhere/store uv run python -m worker publish
```

A second `publish` beside the first exits at once with status 3.

The last one works like any worker until a file it has downloaded and stored is about to be
committed as `fetched`. There it stops its own process with SIGSTOP, and a helper wakes it five
and a half minutes later. Run it beside the other two and read its log: by then another worker
has taken the file, and the commit it makes on waking changes no row. With `--commit any` it
freezes before whichever commit comes first, which for a file that is not there yet is its
release.
