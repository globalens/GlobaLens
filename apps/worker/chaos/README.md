# The chaos harness

It breaks the pipeline on purpose and checks that nothing came of it. The real poller, workers and
publisher (`python -m worker poll`, `work`, `publish`) run over a day of invented GDELT files, on a
real PostgreSQL and a folder as the store, while the harness kills them, freezes them past their
leases, ends their database sessions and starts them again. The end must be, byte for byte, that of
a run that nobody disturbed, and every page on the way must be right as well.

```sh
mise run chaos                     # 6 hours of files, a few seeds: the run on pull requests
mise run chaos -- --full           # a day of files and more seeds: about the nightly run
mise run chaos -- --seeds 7        # one seed again, and nothing else
mise run chaos -- --outages 7      # the same for a run with long outages
mise run chaos -- --help
```

It needs Docker. It prints a summary that ends in the seeds; a failed run keeps its folder, with the
trace, the log of every process and the store of each run.

## What a run is

Every process stops and asks before each lasting effect, and right after it: a statement that
writes, a commit, an object's rename into place, the replacement of `now.json`. The harness lets one
process take one step at a time and decides from the seed who goes next, who is killed there
(`SIGKILL`), who is frozen there (`SIGSTOP`, then `SIGCONT` after another worker has taken the
file over) and whose database session ends there. It owns the clock too, so a day passes in minutes
and leases really expire. So **a seed is the whole of a run**: the same seed, hours, rows and world
give the same trace, line for line, and the first seed is run twice each time to prove it.

| File | What it holds |
|---|---|
| [`world.py`](world.py) | The feed: good files, late, missing, unlisted, partly and wholly broken, bad for ever, and files that the store loses |
| [`child.py`](child.py) | A real process, held on the leash |
| [`control.py`](control.py) | The seed's decisions: who goes next, who dies, who freezes, who loses the database |
| [`places.py`](places.py) | Every place where a process can die between two lasting effects, and the few that a night may miss |
| [`verdict.py`](verdict.py) | The rules checked after every effect, and the comparison at the end |
| [`mutants.py`](mutants.py) | Broken versions of the pipeline, which must be caught |
| [`report.py`](report.py) | The summary |

## What must hold

**At the end** the tier-1 rows, `now.json` and every object it leads to have the digests of the
undisturbed run, and every article of the feed that should be on the site is there exactly once.
Left out of the rows' digest is what says when and how often something was tried (attempts, lease,
times), not what came of it. A run with long outages may pack its shards differently, because a file
can miss its hourly compaction; there the rows of the shards are compared, not the bytes: each
point, each headline with its country, each count, and the newest file's time of each stream.

**After every effect**: a file only moves along the arrows of the state machine; a lease is given
only when it is free or has run out; a change under a lease comes from the session that holds it;
rows are published only by a pass that finishes in the same commit, and by the newest pass; no row
names an object that is not there; `now.json` never goes back, and everything it leads to exists and
has the content its name says.

**On every new page**, not only the last: each file of the last 24 hours that was published when the
pass began is there once, and no file that is not at least loaded. Behind each file are the feed's
own articles, one by one: on the map, in the count of their country, or in the count of those
without a place, with the right headlines. A town that the text names late, with nothing to speak
for it, is nowhere on the map (ADR-0048). The page gives the right time for each stream's newest
file.

**A process that has to stop stops.** Compose starts a process again only when it ends. So a poller,
a worker or a publisher whose database session is gone must end by itself with status 1, and a
second publisher with status 3, each within five minutes of the run's time.

**Broken versions** must be caught, or the harness proves nothing:

| Version | What is broken |
|---|---|
| `no-fence` | the lease check is removed |
| `split-rollup` | the pass is finished outside the transaction that publishes its files |
| `now-first` | `now.json` is written before its shards |
| `worker-lives-on` | a worker without its session goes on trying |
| `poller-ends-well` | a poller without its session ends with status 0 |
| `no-lock` | a second publisher goes on beside the first |
| `hour-twice` | a new publisher's first page shows its last hour twice |
| `no-witness` | a town that is named late is put on the map |

**The harness did its work.** Any set of disturbed runs fails if no poller, no worker or no
publisher was killed, frozen or cut off from the database, or if no page was checked. A cut-off
publisher is always one that was held, so its successor takes over.

## Coverage

`places.py` lists the places by hand, and the harness reports in how many of them it really killed a
process. A night (`--full`) fails if it killed nothing at a place, unless `NOT_KILLED` in that file
says why a night may miss it. The summary also names the places that were killed in the fewest runs,
which is how near a night is to missing one. Some places come seldom, and mostly at a moment at
which the harness holds back: after three faults in a quarter of an hour, or while a held publisher
and its successor are both there. `RARE` lists them, and a run's first kill there does not wait for
either. A night that has still missed a place tries up to 12 more seeds before it fails.

The list cannot rot quietly: a place that a run reaches and the list does not know fails the run,
and `tests/unit/test_chaos_places.py` compares the list with every statement and PUT in the source.
Both tell a write by the first word of its statement, and both refuse a statement whose first word
does not tell: one that writes behind a `with`, one that calls a function of the ledger, and any
verb that nobody has listed. If you add an effect to the pipeline, both tell you.

## What it cannot show

- **Two statements at the same instant.** One process moves at a time. Orders of steps are explored,
  and so are waits for each other's row locks; a race inside PostgreSQL is PostgreSQL's to rule out.
- **A death in the middle of a step.** A process dies between effects, not half-way through a
  statement or a write. PostgreSQL's transactions and the rename make those all or nothing.
- **The database or the machine going down**, or a disk that lies. PostgreSQL runs here without
  `fsync`, and only ever ends one session at a time.
- **A statement or a PUT that fails while the process and its session live on.**
- **An ordinary stop** (`SIGTERM`), as a deploy sends it.
- **Two publishers past the lock.** The second one is always refused, so only the broken
  version `no-lock` ever needs the check of the pass number in the publisher's commit.
- **A file lost or damaged after it was published.** The store loses files here only before that, so
  the repair of a published file is never tried.
- **More than 24 hours of files.** No file grows too old for the page while files still arrive.
- **R2.** The store is a folder. The conditional replacement of `now.json` is the folder's own.
- **Enrichment jobs and tier 2**, which the plan also wants here. They have no code yet.
- **Bugs that the undisturbed run has too**, but for what the pages are held against the feed for.
  A town's position on the map is only compared with the undisturbed run.

One red run is not the pipeline's fault: "does not answer" from a publisher that has just started
and is reading its first Parquet file. It was seen twice on an overloaded machine and never on
GitHub, and the same seed went through when it was run again. The harness forks its processes from
one that has threads, which may be the cause; nobody has shown it.

It runs in [`chaos.yml`](../../../.github/workflows/chaos.yml) on pull requests that touch the
pipeline, and every night in
[`chaos-nightly.yml`](../../../.github/workflows/chaos-nightly.yml) with new seeds. The plan also
keeps the nightly traces in R2. That is switched off until the storage exists.
