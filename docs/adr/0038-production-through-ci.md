# ADR-0038 · Storage, site, previews and map reach production from GitHub Actions, and nowhere else

Status: proposed · 2026-12-21 · Phase 1, tasks 12, 16 and 18

## Context

The plan says production changes only through CI: a plan on the pull request, an apply on merge, short-lived credentials where a provider offers them (master plan §9). None of it existed. The stacks in `infra/live` have never been applied, the site has never been deployed, and the map file lives on one laptop.

The workflows have to be safe to merge before any account exists. They also have to be safe in a public repository, where anyone can open a pull request, and where logs and build artifacts can be read by everyone.

## Prior

Expected: GitHub's short-lived identity would work with Cloudflare, so that no key would be stored. It does not. Cloudflare documents no way to exchange a GitHub Actions identity for an API token (checked 2026-12-21), so narrow stored tokens it is.

## Options considered

**Who runs OpenTofu.**

| Option | Cost and risk |
|---|---|
| GitHub Actions with the policy checks already in `infra/policy` (chosen) | Free here. About 200 lines of our own to order the stacks and compare plans |
| Atlantis | A server of our own that holds every production key and takes webhooks |
| HCP Terraform, Spacelift, env0 | Another account that holds the keys and the state, and a paid plan sooner or later |
| Digger (OpenTaco) | Runs in Actions too, but adds a third-party action and a backend to the path of every key, to save those 200 lines |

**How the plan that was read becomes the plan that runs.** A saved plan passed between jobs would be a public artifact, encrypted but open to anyone to work on. Instead each job plans again, and the apply compares a digest of the changes with the one its run showed. If they differ, it stops.

**How the site goes back.** Checking a new version on a private address before it takes traffic would be better, but the page picks its data from its own hostname, so on another address it is not the same site. So the new version goes live, is checked from outside, and is replaced by the previous one if a check fails. The same checks then run on that one, and the run names what is live. A bad release can be up for a few minutes. Old news is not a fault of the site: the version before reads the same news, so the run turns red and the site stays.

**Who puts a pull request's page up.** The page is built from code nobody has reviewed, and the key that publishes it can change the site.

| Option | Cost and risk |
|---|---|
| Build on `pull_request` with no key, publish from a second workflow on `workflow_run` (chosen) | GitHub runs that one from `main`, and its environment takes no other branch, so no pull request can reach the key. The link does not appear on the pull request by itself |
| Build and publish on `pull_request`, with the owner's approval before each job that has the key | A branch can change the workflow that uses the key, so everything rests on the owner spotting it, on every push and every close |
| `pull_request_target` | It runs beside the keys on a stranger's event. One wrong checkout is enough |

**What a pull request's preview shows.** The planned preview reads real data from storage that does not exist yet. A preview on invented data needs neither storage nor a card, and holds nobody's headlines.

## Decision

**Six workflows, all of which skip with a notice until the owner switches them on.** Each starts with a job that holds no key and names no environment, because GitHub creates a missing environment, unprotected, the first time a job names it.

| Workflow | Starts on | Uses |
|---|---|---|
| `infrastructure.yml` | A pull request (plan) and a merge (apply) that touch a stack | `infrastructure-plan`, then `production` |
| `site.yml` | A merge that changes `deploy/prod.lock` | `production` |
| `site-preview.yml` | A pull request from this repository that touches the site | Nothing: it only builds |
| `site-preview-publish.yml` | The end of a `site-preview` run, and once a day to delete the pages of closed pull requests | `site-preview` |
| `basemap-publish.yml` | A person | `production` |
| `free-preview.yml` | A person | `free-preview` (ADR-0037) |

**Merging is the approval.** That holds only while two GitHub settings are in place, so each workflow's first job asks GitHub for both (`infra/ci/guard.py`) and does nothing without them:

- **The rule on `main`:** changes by pull request, `ci-ok` passed, merged by the owner, no force push, no deletion. It is two rulesets, because a person who may bypass a ruleset bypasses all of it. The first (pull request, `ci-ok`, no force push, no deletion) lets nobody past. The second (only an admin may update, and only through a pull request) is the one the owner passes. No approving review is required: pull requests are opened with the owner's login, and GitHub lets nobody approve their own.
- **The environment's limit:** `production` and `site-preview` take `main` and no other branch.

`production` needs no second click; the owner can add one in the environment's settings, and nothing here changes. `infrastructure-plan` does ask first, because a pull request's files are used beside the passphrase that decrypts the state. Its programs come from `main`: a `mise.toml` can name programs to run and variables for every later step, so the pull request's own is not read.

**"Re-run" cannot go back in time.** GitHub runs an old run again on its old commit. So `site.yml` and `infrastructure.yml` read today's `main`, and `site.yml` looks at the lock once more just before it deploys.

**Infrastructure.** One stack at a time, in order: `bootstrap`, `storage`, `edge`, `web`. A failure stops the ones after it. `infra/policy` refuses any plan that destroys something. The server's own stack is not here: its rebuild has its own path. Every run plans every stack, so a change made by hand in the dashboard shows up in the next one.

**Keys.** Each in the environment of the jobs that use it, and never a secret of the repository, which any branch could read:

| Key | Permission |
|---|---|
| Plan | Workers R2 Storage: Read, and read on the state bucket |
| Apply | Workers R2 Storage: Edit, and read and write on the state bucket |
| Site, pull request pages and the free preview: one key | Workers Scripts: Edit |
| Map | Read and write on the bucket `globalens-cdn` |

Cloudflare cannot limit "Workers Scripts: Edit" to one Worker, so three keys would have had the same power. One key means one setup and one renewal every 90 days, and revoking it stops all three parts at once.

No code from a pull request runs in a job that holds it. That job takes finished files into the one folder that is uploaded, uses the tools and the Worker from `main`, and asks GitHub which pull request the files belong to. Pull requests from forks and from bots get no page. Someone who can push here can still put odd content on such a page. zizmor flags every `workflow_run`; the one exception, with its reason, is in the workflow.

**The map** is uploaded under its content hash, never over an existing file, and only then does a pull request change the hash in `packages/basemap/pins.json`. There is no schedule.

**Storage costs cents, not nothing.** One week of GDELT's files alone is about 9.6 GB of the 10 GB that R2 gives free, and the archive grows after that. `docs/runbooks/infrastructure.md` has the amounts. Cloudflare has a budget alert and no cap.

## Evidence

Nothing here has touched a real account. What ran is in each pull request. For infrastructure: the plan step against real OpenTofu on a stack with no cloud in it, twice, with the same digest; the apply step against a stand-in only, because applies are not allowed outside CI; workflow rules and zizmor with no findings.

## Consequences

Three things stay by hand, once: making the state bucket (`infra/live/bootstrap/README.md`), making the keys, and switching each workflow on. The runbooks list them with their costs.

A workflow edited in a branch of this repository runs as edited, and coding agents push branches here. The only keys a pull request can reach are the read-only ones of `infrastructure-plan`, and those sit behind the owner's approval in the environment's settings, which no branch can change.

**An approval on GitHub shows the owner's login, not the owner.** Coding agents here work with that same login. GitHub cannot tell the two apart, so these settings stop a branch, a stranger and a mistake, but not an agent that sets out to approve. What stands in front of that is on the owner's machine: the agents' own rules (`AGENTS.md`) and the hook in `.claude/hooks/`, which only the owner changes.

A merge that touches a stack may apply a plan that differs from the one the pull request showed, if somebody changed Cloudflare in between. The policy still refuses a destroy.

Revisit when Cloudflare accepts GitHub's identity tokens, or offers a permission for a single Worker.
