# db

SQL lives here and nowhere else. Migrations are dbmate files in `migrations/`, written
expand/contract: additive in the release that needs them, destructive one release later.

| Path | What |
|---|---|
| `migrations/0001_ingest.sql` | The ingest ledger (`ingest.interval`, `ingest.known_gap`, `ingest.publish_pass`) and `prov.source`: Phase 1's data model (`docs/design/p1.md` §5) |
| `migrations/0002_provenance_review.sql` | Records the November source review on existing and fresh databases |
| `migrations/0003_set_aside.sql` | Lets the publisher leave a damaged file out until it is rebuilt ([ADR-0040](../docs/adr/0040-damaged-files-are-set-aside.md)) |
| `roles.sql` | Creates the roles `migrator`, `worker` and `readonly`. Not a migration: see below |
| `Dockerfile` | The node's PostgreSQL 18 image (`server`) and the migration step's image (`migrate`), for `linux/amd64` and `linux/arm64` ([ADR-0014](../docs/adr/0014-node-images-and-stack.md)) |
| `postgresql.conf` | The server's configuration, sized for the paid node's 1.2 GB memory line |
| `migrate.sh` | The migration step: `roles.sql`, each role's password from the node's secret files, then `dbmate up` as `migrator` |
| `rebuild/` | Private Phase 1 ledger export and transactional restore with the node’s PostgreSQL tools |
| `seedgen.py` | Renders the canonical seed rows and checks the latest migration block for each table |
| `seeds/known_gap/` | The master-list script's output behind the June 2025 seed, with the command |
| `tests/unit/` | Checks that need no database. Part of `mise run check` |
| `tests/pg/` | The SQL tests, against PostgreSQL 18 in Docker. Part of `mise run test` |

Still to come: `functions/` (with the first SQL function), and the extensions in the image
(each with the task that needs it).

## Roles

No service connects as a superuser. Roles belong to the cluster, not to one database, so a
migration cannot create them without being a superuser itself. `roles.sql` creates them
instead. It is run as the cluster's initial superuser before `dbmate up`; it sets no password
and is safe to run again. On a node the migration step (`migrate.sh`, in the `migrate` image)
runs it at every start of the stack and then sets each role's password from the node's secret
files (`docs/secrets.md`).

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

This builds the node's PostgreSQL image (`Dockerfile`, target `server`, whose base is pinned by
digest there), starts one throwaway container of it, runs `roles.sql`, applies the migrations
with dbmate as `migrator`, and removes the container. So the tests run on the server the nodes
run. `GL_TEST_PG_IMAGE` points them at another image instead. It needs Docker running and fails
without it. `mise run test` runs the same tests after the unit tests. `mise run check` never
needs Docker.

If a run is killed, its container can be left behind. Remove any with:

```bash
docker ps -aq --filter label=globalens.sqltest=1 | xargs docker rm -f -v
```

## Rehearsing a Phase 1 restore

`mise run test:db` includes the rebuild rehearsal. It uses disposable local databases, release migrations and synthetic inputs. The scripts run beside PostgreSQL 18’s `pg_dump`, `pg_restore`, `psql` and Linux core utilities. `PGDATABASE` names the database, and libpq supplies the connection and authentication. The export connects as `readonly`. The restore connects as `migrator`.

```sh
key=$(sh db/rebuild/export.sh "$PRIVATE_EXPORT_DIR")
# Set PGDATABASE to a new, migrated database before the restore.
sh db/rebuild/restore.sh "$PRIVATE_EXPORT_DIR/$key" "$RETAINED_NOW_JSON"
```

Before the first publication, use `--empty` in place of the pointer file. Retain the original pointer independently when there has been a publication. A populated target, seed mismatch or conflicting pointer stops recovery. Integration with protected CI, the private R2 exports bucket and the provider reinstall follows this local procedure. [Rebuild export contract](../docs/adr/0026-p1-rebuild-export.md)

This procedure is for a planned rebuild, with the writers stopped. A database that was simply lost is
rebuilt by the node itself from a nightly backup and the public journal:
[ADR-0039](../docs/adr/0039-database-recovery.md), [what an operator does](../docs/runbooks/database-lost.md).

## Changing a seed

`0001` is the original bootstrap. `0002` advances the four reviewed source dates from 28 October to 30 November. A database created from the basemap preview already has those dates and can apply `0002`. Rolling back `0002` returns the four November dates to the canonical `0001` dates. Both directions preserve other source IDs, later review dates and independently changed licence, flags or attribution.

Use a new numbered migration for a change to [source rights or credits](../prov/sources.yml) or the [known-gap inputs](seeds/known_gap/README.md). In its up section, bracket the complete expected seed for the affected table with the existing `-- seed:begin <table> …` and `-- seed:end <table>` markers. `seedgen.py render TABLE` prints the original INSERT form; `--values` prints a VALUES relation for a scoped update. Keep the SQL operation limited to the intended rows and fields.

`uv run --no-sync python db/seedgen.py check` compares the latest marked block for each table with the canonical rows. The legacy `write` command performs the same read-only check. Release migrations stay immutable. The PostgreSQL tests apply all migrations and compare the actual tables to `seedgen.py json`.

An archive carrying the older provenance can be restored against the matching older release. Apply the forward migration and export a fresh checkpoint before restoring it against a release with the November seed.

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
