# ADR-0039: A lost ledger is rebuilt by the node, from a nightly backup and a public journal
Status: proposed · 2026-12-21 · Phase 1 · pipeline faults

## Context
The ledger in PostgreSQL decides what has been published and under which number. It lives on one
server's disk. The public files live in R2 and survive that disk.

After a loss, `now.json` names a pass the new database never numbered, so the role guard refuses to
start the poller, the workers and the publisher. That is right: an empty ledger would start again at
pass 1, and browsers ignore a number lower than one they have seen. But there was no way on. No
backup was scheduled, and `db/rebuild/restore.sh` accepts only a dump whose last pass is the one
`now.json` names. A dump from last night is about 120 passes older, so it is refused. That script is
for a planned rebuild (ADR-0026), where the writers are stopped before the dump is made.

There is no shell on a node, so a recovery that needs typed commands cannot be done.

## Prior
No measurement decides this. We expect the loss to be rare and the recovery to be read seldom, so it
must be short, automatic and tested on every change.

## Options considered
- **A nightly dump, and accept what is lost since.** Passes since the dump would be published again
  under new numbers, and the ledger would no longer say when a file was first published.
- **pgBackRest with continuous WAL archiving.** Loses at most a minute. It is the plan's choice for
  Phase 2, with a repository on the free node. On one 4 GB server it adds a service, a repository to
  watch and a restore that needs a shell. When the standby arrives, this decision should be reread.
- **Rebuild the ledger from the public manifests.** Nothing new to write. But they are deleted after
  48 hours, cover 24 hours, and do not hold sizes, checksums, row counts or load times.
- **Dump after every pass.** Always current. It rewrites the whole ledger 120 times a day, and the
  file grows for ever.
- **A nightly encrypted backup, and one small journal object per pass.** Chosen.

## Decision
1. **Journal.** Just before a pass moves `now.json`, it stores the ledger rows it is about to publish
   and its own pass row under `cdn/journal/dt=…/{hash}.json`. `now.json` names that object. The
   object names the journal of the last pass that committed. So the public pointer leads to every
   row ever published. A pass that moved the pointer and died before its commit is skipped by the
   next one's link, as the ledger itself skips it. The objects are outside `live/`, so the 48-hour
   rule does not delete them. They hold no title and no article link.
2. **Backup.** Every night at 02:40 UTC a container reads the three ledger tables in one snapshot as
   the role `readonly`, encrypts them with [age](https://github.com/FiloSottile/age) and stores them
   under a new name in the private bucket `globalens-exports`. It then reads the object back,
   decrypts it and checks every table against its hash, and only then pings the monitor. It goes
   through the role guard as a writer does, so a ledger that is behind the public files never
   becomes the newest backup. Columns are named, so a backup from before a migration that adds one
   still loads.
3. **Recovery.** When the guard finds the ledger behind `now.json`, and only for `publish`, it
   rebuilds it in one transaction: load the newest backup, then add every pass
   it had not finished from the journal. If a backup cannot be read or does not fit, the transaction is undone and an older one is
   tried, up to seven, and then the journal alone. If nothing fits, the ledger is left as it was and
   the guard refuses, as before. The other services wait until it has worked.
4. **What was on its way** when the database was lost is listed again: every quarter hour between the
   oldest and the newest known file that the ledger lacks. The poller only looks forward, so without
   this those files would never be asked for.

`age` is a new dependency of the worker image: one static binary, pinned by checksum for both
architectures. The repository already used it through mise. The alternatives were a Python
cryptography package, which would have us design a file format, and OpenSSL's `enc`, which does not
detect tampering.

## Evidence
- `apps/worker/tests/pg/test_recovery.py`. Its first test uses nothing newer than the old code and
  fails on it with the guard's refusal.
- `test_publish_histories.py` loses the database at random points of random histories and requires
  every published interval back with the same number and columns.
- `deploy/tests/docker/test_stack.py` deletes the database volume of the running stack and starts it
  again.
- `deploy/tests/rehearsal` loses the whole machine after it has published. The new one first cannot
  read the backups and the journal, and changes nothing. Then it can, and goes on with a higher number.

## Consequences
- Nothing published is lost or published twice. What is lost: attempts and errors of files that never
  got through since the backup, marks for damaged files since then (they are found again), and
  numbers of passes that never became public.
- One more PUT per pass. The two write limits (72 for a quarter hour, 65 for an hour) stand: a new
  quarter hour and an hourly compaction each give up one title object.
- Journal objects and backups are kept. By arithmetic, not measurement, a journal object is one or two
  kilobytes and there are about 44,000 a year. A backup holds the whole ledger, about 70,000 rows a
  year. A rule that deletes backups after 35 days belongs in `infra/live/storage`, and is a
  follow-up.
- The journal alone is enough, but it costs one GET for each pass since the first. The backup is what
  keeps a recovery short after months.
- Whoever holds `backup_key` and the bucket's credential can read the ledger, which holds no title and
  no personal data. The encryption matters more later, when the same job covers tables that do.
- The publisher's container holds `backup_key` and a read-only credential for the bucket, because it
  performs the recovery. A separate recovery container would keep the key out of a long-running
  process, but something would have to start it: Docker restarts containers after a reboot without
  asking anyone. Only the nightly job can write to the bucket. It could also delete, so a bucket lock
  on `ledger/` belongs with the rule above.
- Losing the R2 account loses the public files, the journal and the backups together. This record does
  not cover that; the plan's second copy on the free node (Phase 2) does.
- Rollback: the release before this one ignores the journal and `now.json`'s new field. Passes it
  publishes break the chain at that point. After returning to this release, run a backup: the chain
  after it is whole again.
