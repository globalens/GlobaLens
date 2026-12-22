# ADR-0025 — First publication on the paid node

Proposed · 30 November 2026 · Phase 1

## Context

The first pointer depends on both ingestion and a publishing pass. A fresh database has neither the pointer nor any finished pass. A rebuilt database may also lag behind an existing public pointer. In both cases, startup must check the node named in `deploy/prod.lock`.

## Decision

Start one poller, one tier-1 worker and one publisher through the worker image's role guard. Each process checks the primary designation, planned drill and database epoch at every container start. A writer also verifies the visible public sequence is at most the largest sequence reserved in its database. A reserved sequence covers a crash between uploading the pointer and finishing the local transaction.

If HTTPS reports a missing object, the designated primary can start these three processes with a pre-epoch ledger and no finished passes. The poller can then discover the first files. The tunnel waits for the real pointer. All other HTTP failures, malformed responses, unreadable databases and missing previously published pointers stop startup. PostgreSQL and migrations provide the ledger needed for these decisions.

Use the three allocations exercised by the local one-worker capacity replay. Keep the 500 MiB aggregate ingest limit. At this split, the local frozen-feed HTTPS transfer replay finished with swap enabled and lost the publisher with swap disabled. Set each container’s total RAM-plus-swap ceiling to twice its RAM limit, and require the host’s planned swap before accepting this configuration. Verify sustained throughput on the chosen VPS. [Capacity evidence](../../bench/capacity/README.md)

**Changed 21 December 2026.** The split is now 48 MiB for the poller, 300 for the worker and 152 for the publisher. The sum stays 500. A publisher that restarts rebuilds a whole day, which the first replay did not try. It lost the publisher with no swap, as before. The image now makes Arrow return freed memory, and the same restart finishes with swap disabled. Swap stays required as a margin, not to get through a restart.

Compose mounts each service's individual secret files. Tier 1 gets raw and lake write credentials. The publisher gets an independent read-only lake credential, the public bucket write credential and the Healthchecks URL. The poller gets its database password. The node's ordinary Compose file requires the R2 account ID. Folder replay remains available through the worker CLI. [Docker Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/)

## Alternatives and verification

Compose readiness handles the database and migration dependencies. Docker restarts an existing container after reboot without rerunning Compose dependency checks, so the image entrypoint checks the lock and pointer itself. Keeping a hand-seeded public pointer would introduce a production write outside the publisher before first boot. [Docker startup ordering](https://docs.docker.com/compose/how-tos/startup-order/)

The offline node test runs the image entrypoints with synthetic TLS feeds, bucket-scoped signed requests, a separate public pointer and a local ping receiver. It checks that both streams reach a committed pass, that a cold reader can verify the manifest, and that restarting the publisher advances its sequence. The PostgreSQL guard tests cover lost pointers, a restore behind the public sequence, and an unfinished first pass. Rerun `mise run test:node` and `mise run test:ledger` to verify.

A guard acts at startup. Before a second node can publish, Phase 2 still requires a running-writer fence and conditional replacement of the remote pointer. The release lock remains the rollback point for the image and Compose revision.
