# db

SQL lives here and nowhere else. Migrations are dbmate files in `migrations/`, written
expand/contract: additive in the release that needs them, destructive one release later.

| Path | What |
|---|---|
| `migrations/0001_ingest.sql` | The ingest ledger (`ingest.interval`, `ingest.known_gap`, `ingest.publish_pass`) and `prov.source`: Phase 1's data model (`docs/design/p1.md` §5) |
| `migrations/0002_provenance_review.sql` | Records the November source review on existing and fresh databases |
| `roles.sql` | Creates the roles `migrator`, `worker` and `readonly`. Not a migration: see below |
| `seedgen.py` | Renders the canonical seed rows and checks the latest migration block for each table |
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
