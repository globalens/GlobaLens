# ADR-0024 — The worker's R2 object store

Proposed · 30 November 2026 · Phase 1 · Data plane

## Context

Tier 1 writes content-addressed GDELT and lake objects. The publisher reads lake rows and writes public shards, manifests and the current pointer. The storage stack maps the first path component to a bucket. The site fetches from the public CDN bucket, while the worker uses R2's authenticated S3 endpoint. Private fixture replays must still work on disk.

## Prior and alternatives

A low-level S3 client can send a whole byte buffer per operation, perform a HEAD and stream a GET. The worker already has these buffers. Boto3 adds its transfer manager and resource interfaces. Botocore supplies the same request signing, response parsing and retry implementation to boto3 and the AWS CLI. Implementing SigV4 and its retry classification ourselves would put this protocol in our maintenance scope. A sidecar or CLI would add another process to the node's memory budget. Revisit transfer tooling if measured object sizes justify multipart transfers.

## Decision

Use the pinned Botocore S3 client. Its dependencies resolve under the existing workspace release cutoff. Create one client per mounted logical bucket, use region `auto` and derive the HTTPS endpoint from the configured Cloudflare account ID. Each role mounts only the keys for the buckets it needs. The poller does not construct a client. The public site receives neither configuration nor credentials. [Cloudflare's Python SDK example](https://developers.cloudflare.com/r2/examples/aws/boto3/) · [R2 S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/)

A worker or publisher selects its store with either `GL_STORE_DIR` or `GL_R2_ACCOUNT_ID`. The R2 mode reads `r2_<bucket>_access_key_id` and `r2_<bucket>_secret_access_key` from `/run/secrets`, configurable with `GL_R2_SECRETS_DIR`. The worker needs raw and lake. The publisher needs lake for reading and CDN for publishing. Provision only the necessary bucket permissions for each role. Keep this selection explicit on the node.

Use a create-only PUT for raw, lake and immutable live objects. A duplicate write compares the existing bytes before acknowledging success. This also handles the locked facts prefix planned at P1 close. Public live objects use a browser TTL of up to 48 hours, matching the P1 live bucket lifecycle. The mutable pointer uses the design's 15-second directive. Arrow payloads carry the publisher's internal IPC compression without HTTP content encoding. [Conditional operations in R2](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)

## Evidence

The offline SDK operation tests cover object routing, role mounts, stream closure, cache directives and the different outcomes of a missing key, access denial, service failure and an immutable rewrite. The existing local folder and write log remain usable through the CLI.

## Consequences

This choice adds client memory to workers and the publisher. Measure the R2-enabled client in the node memory exercise before finalizing container limits. The SDK may retry a request. The existing logical write log cannot substitute for provider-side request counts. CI must exercise the actual hosted response headers, CORS and cache behavior when the owner authorizes the storage setup.

The P1 publisher still makes an unconditional final write of `now.json` after its database check. A paused publisher can overwrite a newer pointer. Before relying on a remote soak, test an earlier conditional pointer update using R2's atomic If-Match and If-None-Match operations. Restoring a previous ledger still requires the planned epoch protocol. The publisher kernel's existing regression documents the current behavior. [R2 consistency guarantees](https://developers.cloudflare.com/r2/reference/consistency/)
