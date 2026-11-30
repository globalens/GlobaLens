# ADR-0026 · The Phase 1 PostgreSQL rebuild export

Status: proposed · 2026-11-30 · Phase 1, task 7

## Context

The paid-node rebuild preserves the ingest ledger and provenance across a clean PostgreSQL installation. The new installation creates its own role passwords and applies the pinned release’s migrations, including its source and gap seeds. The public `now.json` survives the reinstall in separate storage. A pass may already have reserved a number above the latest published pointer. [Phase 1 design, §11](../design/p1.md) · [Node secrets](../secrets.md) · [Node stack](0014-node-images-and-stack.md)

## Options considered

A physical base backup captures the full cluster, including role state, and binds recovery to the cluster’s storage and configuration. A full logical database dump also includes objects outside the Phase 1 ledger. A plain SQL data export can restore rows in one transaction, but the archive inventory and compression would need separate handling. PostgreSQL's native custom archive provides a table inventory, compression and a consistent logical snapshot. Its tools already ship with the node image. [PostgreSQL 18 pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) · [PostgreSQL 18 pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)

## Decision

Use a private, gzip-compressed, data-only custom archive with an explicit allowlist of `ingest.interval`, `ingest.known_gap`, `ingest.publish_pass` and `prov.source`. The private bucket-relative key is `p1/<schema-sha256>/<archive-sha256>.dump`. The first digest covers the DDL of the `ingest` and `prov` schemas as emitted by the pinned PostgreSQL tool, with generated psql restrict keys and tool-version comments removed. The release’s migrations supply ownership and grants. The second digest covers the exact archive bytes. A retry can reuse an identical existing export. Separate dumps of the same rows may have different archive bytes.

The rebuild workflow must quiesce publishers and ingest, prevent concurrent migrations, and retain the independently stored public pointer before taking the checkpoint. Restore against freshly migrated schemas as `migrator`, with both ledger tables empty. Decode and check the archive inventory and schema fingerprint first. Then take exclusive table locks and restore the data, migration-created seeds and pointer check in one transaction. Require the complete source table to equal the release-generated seed and require each migration-created known gap to retain its semantic fields. Keep the archive’s original gap timestamps, runtime gaps, leases and every publish reservation, including unfinished passes. For a previously published plane, require the retained `now.json` to name the exact latest finished sequence and manifest. For a first publication, explicit `--empty` requires a ledger with no finished pass. The publisher resumes above the highest reserved pass number.

## Evidence and consequences

The disposable database test uses the node’s PostgreSQL 18 image, real migrations and publisher, synthetic rows and a local FolderStore. It saves a pointer and immutable files from a real publication, restores twice into separate migrated databases, compares seeds with their source files, then publishes again against the retained synthetic object store and checks the new pointer and manifest. Failure cases exercise mismatched provenance, a changed schema, a missing finished pointer, a partial archive, a corrupt checksum, an incomplete table inventory and a populated target. [Rehearsal](../../db/tests/pg/test_rebuild.py)

The local export directory uses mode `0700` and each published file uses `0600`. The SHA-256 key detects changed bytes. The protected workflow must obtain the trusted export key and pointer from its private checkpoint and the independent data plane, transfer only to the private exports bucket, validate the remote round trip, and run the actual OVH reinstall and first boot. Rollback means selecting the matching release and an independently verified checkpoint, or abandoning the new target while preserving the original store. A schema extension or a wider backup scope needs an explicit format decision.
