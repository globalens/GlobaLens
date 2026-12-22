# ADR-0029 · Bind node images and the site to one source commit

**Status** Proposed · 30 November 2026 · the lock format stands; the local build evidence and proposal are replaced by [ADR-0036](0036-publishing-images.md)

**Scope** Phase 1 task 16

## Decision

A release proposal adds a `[release]` table with the full Git `source` commit and an
`[images]` table with the four approved GHCR references. Each reference has the form
`ghcr.io/globalens/<image>@sha256:<index digest>`, for postgres, migrate, worker and
edge. The site build uses the same source commit. Existing primary and drill settings
belong to the owner. The role guard continues to accept a Phase 1 lock that predates
image publication. A partial release cannot start guarded services or render a new
node configuration.

Buildx Bake already defines the four targets and both Linux architectures. The local
release command takes its source from Git, exports committed build inputs into a
temporary directory, and uses a Bake overlay for OCI annotations and outputs. Each
target writes an OCI layout and Bake writes its result to one metadata file. The
layout must have one tagged image root whose name, revision and descriptor agree with Bake. The proposal
checks the tagged target name, index digest and size, source, revision and image title.
It verifies linux/amd64 and linux/arm64 against their runnable configurations, and
streams every referenced image layer through its size and SHA-256 checks. The same
checks cover BuildKit attestation manifests, their configurations and payloads. Their
subjects must match the runnable images. The same evidence reproduces the same lock proposal. A failed build can be
retried in a new evidence directory. [Buildx Bake metadata](https://docs.docker.com/reference/cli/docker/buildx/bake/#metadata-file) · [OCI image index](https://github.com/opencontainers/image-spec/blob/main/image-index.md)

The image source commit and the later commit approving the lock serve different purposes.
Compose takes its recipe from the source commit. The containers mount the approval
checkout's lock read-only, preserving its primary and drill decisions. The renderer
requires the source to be an ancestor of that checkout and checks all six base services
against the four digest pins. If that source contains the reports overlay, it also
checks its generate, deliver and observe services against the worker digest and keeps
them behind the reports profile. The timer and the main stack must consume the same
validated model. [GHCR digest references](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#pulling-container-images)

## Release authority

Local index checks establish content identity and architecture. They do not identify
the publishing GitHub workflow. Before rollout the protected workflow must establish
the trusted source on main, publish these exact index bytes, verify the remote digest,
and issue a GitHub artifact attestation for each published image. The node controller
must verify the registry subject, expected repository and signer workflow, selected
source revision, and owner-approved protected lock before pulling anything. The
production site build must use that same revision. A new build of the same revision
can produce different index bytes and needs its own review. [GitHub attestation verification](https://cli.github.com/manual/gh_attestation_verify)

This change delivers the local build, proposal and Compose contract. GHCR publication,
attestation issuance and verification, the bot identity, site deployment, timer
installation, migrations and rollout remain separate task 16 work with owner-controlled
production access. No additional tool or service is required for the local path.
