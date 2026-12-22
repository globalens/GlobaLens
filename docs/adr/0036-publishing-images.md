# ADR-0036 · Build only the images that changed and let one pull request carry a release

Status: proposed · 21 December 2026 · Phase 1 task 16 · replaces the local evidence and proposal part of [ADR-0029](0029-node-release-identity.md)

## Context

Merging a change to `deploy/prod.lock` is how production changes. Something has to build the four node images for two architectures, publish them where the server can fetch them, and put their digests in that file. ADR-0029 fixed the lock's format, which stays. It also had a local command that exported each image to disk and checked every layer, because no registry was in the path yet.

Three facts shaped this decision:

- **A rebuilt image has a new digest even when nothing changed.** Rebuilding all four for every release would restart PostgreSQL for a one-line change to the site.
- **A workflow cannot approve its own pull request, and since 2026 it can almost start its checks.** A pull request opened with the workflow's own token now creates its runs in a waiting state. Someone with write access presses **Approve workflows to run**. Older advice, and [ADR-0011](0011-ci-toolchain.md), say to close and reopen the pull request. [GitHub's documentation](https://docs.github.com/en/actions/concepts/security/github_token)
- **`docker buildx` checks what it copies.** Every blob is addressed by its own SHA-256, so a second check in Python of every layer finds nothing that a pull by digest would accept.

## Options

| Question | Options | Choice |
|---|---|---|
| Which images to build | All four · those a tag in the registry does not cover yet · those whose files differ from the locked release | The last. Git and the approved lock answer it, so nothing depends on a tag that someone with package access could have moved. A test holds the file list to the `COPY` lines |
| Two architectures | QEMU on one runner · one runner of each | One of each. It is free for a public repository, and the image is built on what it runs on |
| Checking the pull request | A personal token or a GitHub App · the workflow's own token and one click | The click. The owner reads and merges this pull request anyway, and a token would be one more secret that can change production |
| Opening the pull request | A marketplace action · about 60 lines around `gh api` | `gh api`. The branch moves to its new commit in one step, so the pull request never closes itself, and no third-party action holds write access |

## Decision

`.github/workflows/images.yml` runs on every push to main, in four jobs, each with only the access it uses:

1. **plan** compares the commit with the locked release: did anything that ships change, and which images did it change?
2. **build** builds those images on an x64 and an arm64 runner and pushes them to GHCR by digest, without a tag.
3. **index** joins each pair into one image and checks that the result holds exactly the two digests that were just built.
4. **propose** opens or refreshes one pull request, from the branch `deploy/next-release`, that changes only `[release]` and `[images]`. Unchanged images keep the digest already in the lock. If main is back at what the lock releases, for example after a revert, it withdraws the pull request. A run that a newer commit has overtaken does nothing.

`deploy/release.py` holds the logic and `deploy/tests/unit/test_release.py` tests it. The local OCI export, its checks and `deploy/release-bake.hcl` are gone.

## Consequences

- An image can be older than the release's `source` commit. Its files are the same at both.
- Tags in GHCR exist only for people. The lock holds digests, and neither CI nor the server believes a tag.
- Until a release is merged, each push to main builds the changed images again. That is a few minutes of free runner time.
- A new input to an image must be added to `INPUTS`. The test fails until it is.
- The base images are pinned by digest inside the Dockerfiles, so a security update to one is a commit like any other.
- Phase 2 adds a signed attestation for each digest in the **index** job. The deployer has a place to check it ([ADR-0035](0035-pull-deployer.md)).
- To undo: revert the workflow. Published images stay, and the lock keeps working.

## What the owner does once

- After the first run, make the four packages public (Organisation → Packages → each package → Package settings → Change visibility). GitHub creates them private. Public packages are free and the server then needs no registry password. GitHub does not let a public package become private again.
- The repository must allow Actions to create pull requests (Settings → Actions → General). It does today.

## Evidence

Unit tests cover what is built, the join, and every API call of the pull request, including a fork's branch of the same name, a moved tag and a revert. The workflow itself first runs when it reaches main: pushing to GHCR and opening the pull request are not verified before then.
