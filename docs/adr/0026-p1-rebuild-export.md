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

## Private R2 checkpoint handoff

After fencing writers and migrations, read `globalens-cdn/now.json` through the signed S3 origin with a separate CDN object-read client. Preserve its exact bytes. Only `GetObject` returning HTTP 404 with `NoSuchKey` establishes first-publication absence. Network failures, denied access, missing buckets, invalid bodies and generic 404s stop the checkpoint. A successful inspection of PostgreSQL cannot substitute for this origin read. Keep the fence through restoration and the decision to resume publication. [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/)

Hand the resulting pointer and `export.sh`'s key to `db/rebuild/checkpoint.py`. It streams and checks the local archive, sends a create-only `PutObject` to private `globalens-exports`, then streams the stored object back. Both byte length and SHA-256 must match, including when an existing object wins a concurrent write. The schema digest retains its separate meaning and is validated during `restore.sh`. Use the existing pinned Botocore client. Direct, single-part requests suffice up to R2’s published per-request ceiling. A larger archive requires a separately tested multipart path with a conditional completion request. [Conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) · [R2 limits](https://developers.cloudflare.com/r2/platform/limits/)

The adapter requires a preflight callback that runs `restore.sh` on a newly migrated disposable database and returns its exit status. It supplies the downloaded archive and retained pointer file, or confirmed absence for `--empty`. An exposed pointer for an unfinished pass fails here, before reinstall eligibility. After a successful preflight the adapter reads the origin again, then creates and reads back `p1/checkpoints/<sha256>.json` in the private exports bucket. This receipt binds the archive's key and size to the original pointer bytes (base64) or explicit absence (JSON `null`). A standalone archive is insufficient evidence. Keep the returned receipt key in a trusted protected drill record. Only this caller-verified key may select a restore. Conditional writes protect cooperating writers. The storage plan gives the exports bucket no provider immutability lock.

During restore, fetch and hash-check the named receipt and archive with a private exports object-read client, and compare the original pointer to the current CDN origin again. The adapter yields a private local archive and pointer only after all checks pass. The fresh database still runs `restore.sh` and must demonstrate resumed publication. The capture client needs exports object read/write. The independent CDN client needs object read only. These are protected rebuild credentials, separate from the runtime worker and publisher. The caller supplies the bucket-scoped clients; credential issuance, cross-run coordination and a live R2/OVH rehearsal remain owner-controlled. Keep SDK traces, payloads, raw provider errors and private scratch out of logs or public artifacts. [R2 credential scopes](https://developers.cloudflare.com/r2/api/tokens/)

## Admission to the old primary during a planned rebuild

For a planned reinstall, call `capture_planned_pointer` with the frozen source reader and
the independent CDN origin reader. The highest reserved publication must have finished and
must match the sequence and manifest in the retained pointer. An empty source requires an
absent origin. An interrupted request can reach storage after its database connection closes.
A newer outstanding reservation therefore blocks readiness even while the origin still serves
the previous finished pass. Ordinary archive recovery still preserves burned reservations.

This observation is valid only under a continuing source hold and independently established
custody of every publisher that could update the origin. A protected caller must verify both
before issuing the readiness record. With the reviewed conditional writer, a delayed older
request loses its original comparison after a newer pass commits. An unknown writer keeps
the drill blocked. R2 evaluates supported conditions at commit time. Its bucket locks protect
existing objects and allow a first creation. The local planned-cut check needs read access
only. [R2 conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)
· [R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)

A logical archive can be consistent while the old primary continues to accept intervals. A
disposable restore and a matching public pointer do not detect a newly listed interval that
has yet to publish. The protected rebuild must hold the source before capturing the pointer or
starting the source dump. Ordinary archival and restore keep their existing interfaces. Only
protected orchestration can decide whether a particular archive is eligible for a drill.
[PostgreSQL logical dumps](https://www.postgresql.org/docs/18/app-pgdump.html)

Use the existing database owner's maintenance connection to close ordinary writer admission on
the named source database. The immutable, service-wide protected hold binds the operation,
independently approved source generation and digest of the original CONNECT record. This
record contains the database name, cluster identifier, database OID and original CONNECT grants. The source component accepts the standard P1 grants. It
requires the four login roles of the dedicated P1 cluster, with postgres as the sole login
superuser and the three application roles holding their original attributes and memberships.
It refuses unexpected ownership or custom CONNECT privileges. It changes neither passwords nor
cluster-wide login rights. A dedicated readonly source connection can still run pg_dump. The
replacement has its own database and credentials.

The committed ACL survives a coordinator disconnect. A short maintenance-database advisory
lock serializes pause, abort and retry. The maintenance connection uses PostgreSQL 18's
default READ COMMITTED isolation so each observation sees committed changes. The supplied decision reader must authenticate fresh
private authority for the same operation while that lock is held. A disconnected controller,
expired deadline, absent receipt or known provider failure cannot by itself authorize restoring
access. Only a positively confirmed winning abort can restore the original P1 grants on the
bound source. The protected caller verifies the original generation again before recovery.

PostgreSQL checks CONNECT during session startup. A worker admitted before the cutoff can
still commit. The old writer processes must finish and the protected release must keep them
and migrations stopped. The database check refuses a connection still starting, a remaining
session other than the verified source reader role, or a prepared transaction. It checks the
source reader's catalog identity, ownership of source objects, write privileges and access to
application routines that run with their owner's permissions. A different database on the same
cluster cannot stand in for the source. [PostgreSQL privileges](https://www.postgresql.org/docs/18/ddl-priv.html) · [PG18 database connection startup](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/init/postinit.c)

This component supplies database evidence. The protected caller must separately establish
exclusive publication authority, account for requests that could already have passed their
database checks, and verify the retained origin again before submission. The source ACL
cannot invalidate an object-store credential or a pending conditional PUT. Source superuser
and deployment authority stay with the protected operator. A service-stop observation, a
shared submission receipt or a historical archive cannot independently certify those conditions.
