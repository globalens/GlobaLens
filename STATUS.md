# GlobaLens: status and plan

This is the source of truth for where the project stands and what comes next, for every agent and every person working on it.

- The rules are in [`AGENTS.md`](AGENTS.md).
- Read this file first, and update it at the end of every session (see "Keeping this file true").

Last updated: 29 November 2026.

## The project in brief

GlobaLens is a live globe of the world's news by place, language and time, built on GDELT. You rotate the globe under the Lens and read the real headlines there, in their original languages. Later phases add Exposure (attention measured against severity, per language) and evaluated multilingual stories. It runs CDN-first, on $20 a month at most, with open infrastructure as code.

- **The plan of record** is [`docs/3.0/master-plan.md`](docs/3.0/master-plan.md), revision 9. Its §0 is the one-screen summary.
- **Each phase has a design note**, `docs/design/pN.md`, which the owner approves before any code is written. Phase 1's is [`docs/design/p1.md`](docs/design/p1.md):
  - §9 lists the tasks;
  - §12 says what can start now and what waits;
  - §13 holds the owner's questions.
- **Decisions** are recorded as ADRs in [`docs/adr/`](docs/adr/).

## Where things stand

We are in **Phase 1 of 10, First Light**: a walking skeleton on real data.

### On `main`

| Task | What it is |
|---|---|
| 1 | The render spike's pre-registration (`lab/p1-render/prereg.md`) |
| 2, desktop half | The render spike on the desktop ([`docs/bakeoffs/p1-render.md`](docs/bakeoffs/p1-render.md)). The phone half waits for a reference phone (Q2). |
| 3 | The 2025 prototype is tagged `v1-hackathon` and removed from `main`. Its retro is [`docs/retro/v1.md`](docs/retro/v1.md). |
| 4 | The monorepo skeleton |
| 8 | `db/migrations/0001_ingest.sql` |
| 9 | `packages/gdelt` |
| 10 | The poller and the fenced ledger (a depth kernel) |

### Open pull requests

All of these wait on the owner. Each description says what was verified and what is left.

| PR | Task | Waiting on |
|---|---|---|
| [#14](https://github.com/globalens/GlobaLens/pull/14) | 5, CI | A fresh review token, then merge. The `claude-review` check fails until then; the other checks pass. **Merge it first**: no other pull request gets CI until it is on `main`. |
| [#16](https://github.com/globalens/GlobaLens/pull/16) | 11, data plane v1 | The owner's line-by-line review of its kernel part, and the write-budget decision (options a to d in the PR) |
| [#19](https://github.com/globalens/GlobaLens/pull/19) | 6, OpenTofu bootstrap and storage | Review, plus two decisions: how the storage stack is applied (recommended: an infra apply workflow in its own PR after #14), and whether `infra` joins the pnpm workspace. Nothing has been applied. |
| [#21](https://github.com/globalens/GlobaLens/pull/21) | 7, the paid node's stack (local half) | Review, plus one or two workers (recommended: one, which stays inside §4's memory line) |
| [#22](https://github.com/globalens/GlobaLens/pull/22) | 12, the Next.js shell (local half) | Review. ADR-0006 (hosting) stays Proposed until Cloudflare confirms three things: the headers file, the not-found page and preview URLs. |

### ADR numbers already claimed

| Number | Claimed by |
|---|---|
| 0011 | #14 |
| 0012 | #16 |
| 0003, 0013 | #19 |
| 0014, 0015 | #21 |
| 0006, 0016 to 0020 | #22 |
| 0021 | #23 (task 18) |

A new ADR takes 0022 or later.

### Draft pull requests

This is unfinished work, pushed so that any agent can continue it.

- **[#23](https://github.com/globalens/GlobaLens/pull/23), task 18, the basemap.** The owner approved its plan: tippecanoe for the admin polygons, and a spare style past zoom 7 (no roads or built-up areas).
  - Written so far: the style, its fallbacks, the build image and scripts, and the join to GDELT's location codes.
  - 80 of 86 tests pass. The six failures wait on `pins.json`.
  - Left to do:
    - finish the Serbia code fix;
    - fill `pins.json`;
    - write the workflow and ADR-0021;
    - add the `prov/sources.yml` entries;
    - run `mise run check`.
  - Its description is the full hand-over.
- **[#24](https://github.com/globalens/GlobaLens/pull/24), uv's rolling `exclude-newer`.** It lets Renovate's PyPI updates lock, and touches ADR-0001, ADR-0008, `pyproject.toml` and `uv.lock`. It waits for #14. Then it needs a rebase and the two small edits listed in its description.

### Not set up yet

- Cloudflare R2. It needs a card on file, at $0 inside the free tier.
- The OVH server.
- Healthchecks.io.
- The reference Android phone.

There is no domain, by decision: Phase 1 runs on Cloudflare's free `workers.dev` and `r2.dev` addresses (P1 note §12.1).

## What's next

The steps are in order. *(owner)* marks a step only the owner can take.

1. *(owner)* Save a fresh review token, rerun the review on #14, then merge #14.
   - Run `claude setup-token` in a terminal wide enough to print the token on one line.
   - Then run `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo globalens/GlobaLens`.
2. *(owner)* Install Renovate, and add the ruleset that requires `ci-ok`, with the merge queue.
3. Bring each open PR up to date with `main` and get `ci-ok` green. The owner then reviews and merges them.
   - Expect small conflicts in the shared files: `mise.toml`, `package.json`, `turbo.json`, `pnpm-lock.yaml`, `uv.lock`, `prov/sources.yml` and `.gitignore`.
   - #16 edits the ledger rule in `CLAUDE.md`. Move that edit into `AGENTS.md`.
4. Before 14 December 2026, deal with #14's OSV-Scanner exception for minimatch (GHSA-g3hv-75wg-m249, in `.github/osv-scanner.toml`), which expires that day. Update minimatch, or renew the exception with a reason.
5. Finish task 18 ([#23](https://github.com/globalens/GlobaLens/pull/23)), following the list in its description.
6. **Build the visible product as soon as #16 and #22 are on `main`**: task 13 (layers), task 14 (the Lens v0) and task 15 (badge, chips and URL state). Hold them to the UI bar below.
7. *(owner)* Set up the accounts and servers:
   - enable R2 and run the one-time bootstrap apply (#19's runbook);
   - order the OVH server;
   - confirm the Cloudflare items behind ADR-0006.
8. Then:
   - task 16, deploy, which starts the 7-day freshness soak;
   - task 17, the pages;
   - task 19, the cost panel;
   - task 2's phone half, once Q2 names a phone;
   - task 20, the close.

## The phases

There is no calendar. A phase starts when the one before it has passed its definition of done (plan §10).

1. **First Light** (current): both GDELT streams run through a crash-proof ledger, and a static globe's Lens lists real headlines.
2. **The Lens**:
   - instant readouts in a Web Worker;
   - story groups;
   - an English gloss on every headline;
   - a second server with a rehearsed failover;
   - accessibility and mobile;
   - `/engine`.
3. **Infrared & E**: severity, the Exposure model, Press E, the bring-your-own-key vault and the pivot gate. This is the first stop point: a complete portfolio piece.
4. **Stories**: multilingual stories, cross-lingual search and shareable Shots.
5. **Crisis Ledgers**: crisis linking and quantification, the first weekly report, the MCP server and the first outside testers.
6. **Long Exposure**: a decade backfill, replayable as of any date.
7. **Wavefront**: how stories travel.
8. **Explain & Open**: computed-first explanations, open data and launch hardening. The site opens to the public.
9. **Agents & Launch**: the Analyst, the MCP App and the public launch.
10. **Depth & Hardening**: bake-offs, a timed rebuild from code, and frozen metrics.

## Decisions on record

- The site gets no domain until a task truly needs one (20 November 2026).
- Payment steps wait until a task needs them, and each one names the task and the amount.
- The project stays at or under $20 a month at every spending cap. Live AI for visitors is bring-your-own-key, and no GPUs are rented (plan §8 and §14).
- The desktop reference machine is an Apple M3 Pro (15 November 2026).

### Still open

- **Q2: which Android phone is the reference.** It holds task 2's go or no-go and the Phase 1 close.
- **A Phase 2 design question from task 11.** GDELT's translated files sometimes repeat record numbers, so Phase 2's planned unique key would drop articles. #16 has the details.

## How to work here

- **Think before you build.** For each task, read the plan and the phase's design note. Then look for a better way:
  - a newer tool, library or platform feature;
  - an open-source project that already solves the problem;
  - a simpler design.

  The plan is the default, not a cage. Decide what is best for the project, say why, and record it. A new dependency or service needs an ADR; a change of plan needs a plan revision pull request. The owner approves both.
- **Done means verified.** `mise run check` passes, the task's tests and evals pass, and the pull request says what was checked and how. Never report a result you did not run.
- **The owner decides** merges, money, production changes and anything public. Keep to one task per pull request, and ask before each push.
- **Keeping this file true.** At the end of every session, update "Where things stand" and "What's next". Do it in the same pull request as the work, or in a small docs pull request. Don't rely on chat history or on any one tool's memory.

## The UI bar

The UI is the product. It must be clean, fast, efficient and modern, and it is held to the same standard as the ingest.

- **The target.**
  - The P1 visual target in [`docs/design/p1/`](docs/design/p1/): six frames and a motion sketch.
  - The P1 note's §3.
  - The experience and design system in plan §4.
  - The tokens and the five primitives in `packages/ui` (#22).
- **Fast is measured, not felt.**
  - First paint is the SVG globe shipped with the page.
  - The size-limit budgets.
  - The Lens frame budget, checked under CPU throttling and on real devices.
  - No third-party script.
- **Accessible.** axe reports 0 serious issues, every control works from the keyboard, and every headline carries its `lang` and `dir`.
- **Modern means current.** Before building a screen, check what browsers and libraries offer now, and use whatever makes it better within the budgets.
- **Every phase ends with a polish pass**: a design critique and an accessibility review on screenshots, and no unfinished loading, empty or error state.

## Picking up the work

1. Read `AGENTS.md`, this file and the current phase's design note.
2. Read the open pull requests: `gh pr list --repo globalens/GlobaLens`.
3. Take the first step in "What's next" that is not the owner's. Plan it, and show the plan to the owner before writing code.

## On the owner's machine

These notes are for agents running locally.

- **Tools.**
  - Run tools through `mise exec --`.
  - The local mise is old. It can't verify new Node releases, and it checks no signatures for OpenTofu, age or Conftest, so verify those by hand.
  - pyenv breaks on `.python-version`, and bare `pnpm` can't run pnpm 12.
  - The shell is zsh: never name a shell variable `path`.
- **Real data stays out of the repository.**
  - The real GDELT fixture week is at `~/Projects/GlobaLens-fixtures/gkg-week` (9 to 15 November 2026). Set `GLOBALENS_FIXTURE_WEEK` to run the week-long checks.
  - The fixture week and the task 11 live store beside it hold real headlines: never commit either.
- **Claude Code sessions.** The sessions for tasks 5, 6, 7, 11, 12 and 18 are paused, each with a worktree under `.claude/worktrees/`.
