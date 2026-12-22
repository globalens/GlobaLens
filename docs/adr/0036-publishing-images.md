# ADR-0036 · Name images after their inputs and let one pull request carry a release

Status: proposed · 21 December 2026 · Phase 1 task 16 · replaces the local evidence and proposal part of [ADR-0029](0029-node-release-identity.md)

## Context

Merging a change to `deploy/prod.lock` is how production changes. Something has to build the four node images for two architectures, publish them where the server can fetch them, and put their digests in that file. ADR-0029 fixed the lock's format, which stays. It also had a local command that exported each image to disk and checked every layer, because no registry was in the path yet.

Three facts shaped this decision:

- **A rebuilt image has a new digest even when nothing changed.** Naming images after the commit would hand the server four new images for a one-line change to the site, and restart PostgreSQL each time.
- **A workflow cannot approve its own pull request, and since 2026 it can almost start its checks.** A pull request opened with the workflow's own token now creates its runs in a waiting state. Someone with write access presses **Approve workflows to run**. Older advice, and [ADR-0011](0011-ci-toolchain.md), say to close and reopen the pull request. [GitHub's documentation](https://docs.github.com/en/actions/concepts/security/github_token)
- **`docker buildx` checks what it copies.** Every blob is addressed by its own SHA-256, so a second check in Python of every layer finds nothing that a pull by digest would accept.

## Options

| Question | Options | Choice |
|---|---|---|
| Image tag | The commit · a hash of the files the image is built from | The hash. Unchanged files give the same image, so the same digest, so no restart. A test holds the file list to the `COPY` lines |
| Two architectures | QEMU on one runner · one runner of each | One of each. It is free for a public repository, and the image is built on what it runs on |
| Checking the pull request | A personal token or a GitHub App · the workflow's own token and one click | The click. The owner reads and merges this pull request anyway, and a token would be one more secret that can change production |
| Opening the pull request | A marketplace action · about 60 lines around `gh api` | `gh api`. The branch moves to its new commit in one step, so the pull request never closes itself, and no third-party action holds write access |

## Decision

`.github/workflows/images.yml` runs on every push to main, in four jobs, each with only the access it uses:

1. **plan** compares the commit with the locked release. If nothing that ships has changed, the run ends. It then asks the registry which of the four images it already has.
2. **build** builds the missing ones on an x64 and an arm64 runner and pushes them to GHCR.
3. **index** joins each pair into one image.
4. **propose** reads the four digests back from the registry and opens or refreshes one pull request, from the branch `deploy/next-release`, that changes only `[release]` and `[images]`. A run that a newer commit has overtaken proposes nothing.

`deploy/release.py` holds the logic and `deploy/tests/unit/test_release.py` tests it. The local OCI export, its checks and `deploy/release-bake.hcl` are gone.

## Consequences

- An image can be older than the release's `source` commit. Its files are the same as at that commit, which is what the name proves.
- Tags in GHCR can be moved by anyone who can write packages. The lock therefore holds digests, and the server never reads a tag.
- A new input to an image must be added to `INPUTS`. The test fails until it is.
- The base images are pinned by digest inside the Dockerfiles, so a security update to one is a commit like any other.
- Phase 2 adds a signed attestation for each digest in the **index** job. The deployer has a place to check it (ADR-0035).
- To undo: revert the workflow. Published images stay, and the lock keeps working.

## What the owner does once

- After the first run, make the four packages public (Organisation → Packages → each package → Package settings → Change visibility). GitHub creates them private. Public packages are free and the server then needs no registry password. GitHub does not let a public package become private again.
- The repository must allow Actions to create pull requests (Settings → Actions → General). It does today.

## Evidence

Unit tests cover the naming, the "did anything ship" rule, the registry answers and the pull request's API calls. The workflow itself first runs when it reaches main: pushing to GHCR and opening the pull request are not verified before then.
