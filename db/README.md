# db

SQL lives here and nowhere else. Migrations are dbmate files in `migrations/`, written
expand/contract: additive in the release that needs them, destructive one release later.

| Path | What |
|---|---|
| `migrations/0001_ingest.sql` | The ingest ledger (`ingest.interval`, `ingest.known_gap`, `ingest.publish_pass`) and `prov.source`: Phase 1's data model (`docs/design/p1.md` §5) |
| `roles.sql` | Creates the roles `migrator`, `worker` and `readonly`. Not a migration: see below |
| `seedgen.py` | Writes the seed rows of `0001` from their sources, and checks them |
| `seeds/known_gap/` | The master-list script's output behind the June 2025 seed, with the command |
| `tests/unit/` | Checks that need no database. Part of `mise run check` |
| `tests/pg/` | The SQL tests, against PostgreSQL 18 in Docker. Part of `mise run test` |

Still to come: the `Dockerfile` (PostgreSQL 18 with its extensions, Phase 1 task 7) and
`functions/` (with the first SQL function).

## Roles

No service connects as a superuser. Roles belong to the cluster, not to one database, so a
migration cannot create them without being a superuser itself. `roles.sql` creates them
instead. It is run once per cluster, as the cluster's initial superuser, before the first
`dbmate up`; it sets no password and is safe to run again. The node's bootstrap (task 7) runs
it and gives each role its password from the secrets store.

| Role | May |
|---|---|
| `migrator` | Run DDL. It owns the database and everything the migrations create. dbmate connects as this role |
| `worker` | Select, insert and update in the three `ingest` tables. No delete: ledger rows are never removed |
| `readonly` | Select from all four tables |

Each migration grants what its own tables need, by name.

## Running the tests

```bash
mise run test:db
```

This starts one throwaway PostgreSQL 18 container (the image is pinned by digest in
`tests/pg/test_0001_ingest.py`; `docs/adr/0007-sql-tests-and-yaml.md` says why that one), runs
`roles.sql`, applies the migrations with dbmate as `migrator`, and removes the container. It
needs Docker running and fails without it. `mise run test` runs the same tests after the unit
tests. `mise run check` never needs Docker.

If a run is killed, its container can be left behind. Remove any with:

```bash
docker ps -aq --filter label=globalens.sqltest=1 | xargs docker rm -f -v
```

## The seeds in `0001`

Two tables are seeded by the migration, and neither seed is typed by hand:

- `prov.source` comes from [`prov/sources.yml`](../prov/sources.yml), the source of truth for
  upstream datasets and their licences.
- `ingest.known_gap` comes from the saved output of the master-list script
  ([`seeds/known_gap/`](seeds/known_gap/README.md)).

The rows sit in the migration between `-- seed:begin <table>` and `-- seed:end <table>` lines.

```bash
uv run --no-sync python db/seedgen.py check
```

exits with 1 and prints the difference when the migration and a source disagree; a unit test
runs it, so `mise run check` catches the drift. To rewrite the rows from the sources:

```bash
uv run --no-sync python db/seedgen.py write
```

**Once `0001` has been applied to production its text is frozen.** After that, a change to
`prov/sources.yml` goes into a new migration, and the unit test that compares `0001` with the
whole file has to learn to add the later migrations up. That work belongs to the task that
adds the next source. The SQL test that compares the migrated table with `prov/sources.yml`
stays true through it.

## Writing a migration

- One file per change, `NNNN_name.sql`, with `-- migrate:up` and `-- migrate:down`.
- The down section drops exactly what the up section creates, without `cascade`.
- No `create role` and no password in a migration.
- dbmate's schema dump is off in the tests (`--no-dump-schema`): no `schema.sql` is committed.


## Public operational statistics

From the checkout, run `python -m apps.jobs.stats` with the reporting database's libpq settings and mounted `PGPASSFILE`. The command forces the `readonly` login and a read-only transaction. It prints a public JSON document only after the aggregate query succeeds. The scheduler must check the exit code before replacing `cdn/stats.json`. Database diagnostics and connection details stay out of the public output.

By default the report covers the most recent full seven-day UTC grid ending at least 24 hours ago. Pass both `--start` and `--end` to select a smaller interval. The start is inclusive, the end exclusive. `--as-of` reproduces a historical cutoff. Use the actual start of observation when interpreting a new site's first week.

New v1 reports include `ledger_30m`, the number of scheduled intervals with a matching finished publication pass by the 30-minute deadline. Divide by every slot in the window (`expected + known_gaps`) for freshness. The original v1 fields `grid_30m` and `complete_24h` exclude recorded gaps, with `expected` as their denominator. Earlier v1 reports only contain these gap-adjusted figures. Separately, discrete median and 95th-percentile latencies measure local discovery to committed publication. After a polling outage, a recovered file can have a short discovery latency and still miss its grid deadline. Neither calculation can recover the upstream listing instant or prove that a visitor could reach the CDN. The hosted soak needs independent public observations.

Publisher figures sum the recorded PUT counts and attempted payload bytes on finished passes in the same time window. A pass without usable counters contributes to the completed count only. An explicit empty breakdown contributes zero. Tier-1 writes, unfinished or unrecorded attempts, and transfer or storage charges are outside these counters. The source query returns no URLs, titles, object keys, raw counters or database error text. [Query](reports/stats.sql)

### Fixed seven-day ledger freshness

Run `python -m apps.jobs.stats --soak-start 2026-11-16T00:00:00Z --as-of 2026-11-23T00:15:00Z` (illustrative dates) from the release checkout with the same reporting login. Record the aligned UTC start when public observation begins and reuse it for every run. The command fixes the end exactly seven days later. The last included interval's deadline is 15 minutes after that end. Omit `--as-of` to use the current time. Keep the result separately from `stats.json`. The daily sender continues to publish the v1 report. Both commands read the same full-grid count in the reporting query.

Each stream has 672 scheduled slots. Every absent interval counts against the 30-minute freshness target, including a recorded known gap. The v1 completeness calculation still excludes recorded gaps. The fixed-window command counts a slot when its published interval identifies its own finished, manifest-bearing pass and the publisher's recorded time is at or before the slot's deadline. The publisher exposes the origin pointer before it starts the transaction that marks the interval and finishes that pass. The query reads committed rows in one snapshot. Its cutoff applies to the recorded times; replaying a cutoff later can see a transaction that was still open at that time.

Both streams must independently reach 99% by integer comparison. A combined stream average can hide misses. Exit status 0 means both ledger thresholds were met, 3 means either missed, and other nonzero statuses mean the command could not produce a verdict. Public acceptance also requires independent, timed observations of the data from the site during the same window. Retain the original result if an outage extends the soak.
