# db

SQL lives here and nowhere else. Migrations are dbmate files in `migrations/`, written
expand/contract: additive in the release that needs them, destructive one release later.

| Path | What |
|---|---|
| `migrations/0001_ingest.sql` | The ingest ledger (`ingest.interval`, `ingest.known_gap`, `ingest.publish_pass`) and `prov.source`: Phase 1's data model (`docs/design/p1.md` §5) |
| `roles.sql` | Creates the roles `migrator`, `worker` and `readonly`. Not a migration: see below |
| `Dockerfile` | The node's PostgreSQL 18 image (`server`) and the migration step's image (`migrate`), for `linux/amd64` and `linux/arm64` ([ADR-0014](../docs/adr/0014-node-images-and-stack.md)) |
| `postgresql.conf` | The server's configuration, sized for the paid node's 1.2 GB memory line |
| `migrate.sh` | The migration step: `roles.sql`, each role's password from the node's secret files, then `dbmate up` as `migrator` |
| `rebuild/` | Private Phase 1 ledger export and transactional restore with the node’s PostgreSQL tools |
| `seedgen.py` | Writes the seed rows of `0001` from their sources, and checks them |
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

For each stream, expected slots exclude dated known gaps and include missing files. The 30-minute and 24-hour counts use the nominal stamp grid. Separately, discrete median and 95th-percentile latencies measure local discovery to committed publication. After a polling outage, a recovered file can have a short discovery latency and still miss its grid deadline. Neither calculation can recover the upstream listing instant or prove that a visitor could reach the CDN. The hosted soak needs independent public observations.

Publisher figures sum the recorded PUT counts and attempted payload bytes on finished passes in the same time window. A pass without usable counters contributes to the completed count only. An explicit empty breakdown contributes zero. Tier-1 writes, unfinished or unrecorded attempts, and transfer or storage charges are outside these counters. The source query returns no URLs, titles, object keys, raw counters or database error text. [Query](reports/stats.sql)
