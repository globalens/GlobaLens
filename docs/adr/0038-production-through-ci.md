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

**How the site goes back.** Checking a new version on a private address before it takes traffic would be better, but the page picks its data from its own hostname, so on another address it is not the same site. So the new version goes live, is checked from outside, and is replaced by the previous one if a check fails. A bad release can be up for a few minutes.

**What a pull request's preview shows.** The planned preview reads real data from storage that does not exist yet. A preview on invented data needs neither storage nor a card, and holds nobody's headlines.

## Decision

**Five workflows, all of which skip with a notice until the owner switches them on.** Each starts with a job that holds no key and names no environment, because GitHub creates a missing environment, unprotected, the first time a job names it.

| Workflow | Starts on | Uses |
|---|---|---|
| `infrastructure.yml` | A pull request (plan) and a merge (apply) that touch a stack | `infrastructure-plan`, then `production` |
| `site.yml` | A merge that changes `deploy/prod.lock` | `production` |
| `site-preview.yml` | A pull request from this repository that touches the site | `site-preview` |
| `basemap-publish.yml` | A person | `production` |
| `free-preview.yml` | A person | `free-preview` (ADR-0037) |

**Merging is the approval.** `production` can be used only from `main`, and only the owner merges there. It needs no second click; the owner can add one in the environment's settings, and nothing here changes. `infrastructure-plan` does ask first, because a pull request's code would run beside the passphrase that decrypts the state.

**Infrastructure.** One stack at a time, in order: `bootstrap`, `storage`, `edge`, `web`. A failure stops the ones after it. `infra/policy` refuses any plan that destroys something. The server's own stack is not here: its rebuild has its own path. Every run plans every stack, so a change made by hand in the dashboard shows up in the next one.

**Keys.** One key for each job, in the environment of that job alone:

| Key | Permission |
|---|---|
| Plan | Workers R2 Storage: Read, and read on the state bucket |
| Apply | Workers R2 Storage: Edit, and read and write on the state bucket |
| Site | Workers Scripts: Edit |
| Pull request previews | Workers Scripts: Edit |
| Map | Read and write on the bucket `globalens-cdn` |

Cloudflare cannot limit "Workers Scripts: Edit" to one Worker, so the preview key could change the site too. Two things stand in front of it. No code from a pull request runs in the job that holds it: that job takes finished files, and uses the tools and the Worker from `main`. And because a branch can change the workflow itself, the environment asks the owner before each such job; the workflow does nothing until that is set up. Pull requests from forks and from bots get no preview.

**The map** is uploaded under its content hash, never over an existing file, and only then does a pull request change the hash in `packages/basemap/pins.json`. There is no schedule.

## Evidence

Nothing here has touched a real account. What ran is in each pull request. For infrastructure: the plan step against real OpenTofu on a stack with no cloud in it, twice, with the same digest; the apply step against a stand-in only, because applies are not allowed outside CI; workflow rules and zizmor with no findings.

## Consequences

Three things stay by hand, once: making the state bucket (`infra/live/bootstrap/README.md`), making the keys, and switching each workflow on. The runbooks list them with their costs.

A workflow edited in a branch of this repository runs as edited, and coding agents push branches here. So every key a pull request can reach sits behind the owner's approval in the environment's settings, which no branch can change. The price is a click for each preview. A second, free Cloudflare account for previews would remove it.

A merge that touches a stack may apply a plan that differs from the one the pull request showed, if somebody changed Cloudflare in between. The policy still refuses a destroy.

Revisit when Cloudflare accepts GitHub's identity tokens, or offers a permission for a single Worker.
