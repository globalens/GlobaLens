# GlobaLens: status and plan

This is the source of truth for where the project stands and what comes next, for every agent and every person working on it.

- The rules are in [`AGENTS.md`](AGENTS.md).
- Read this file first, and update it at the end of every session (see "Keeping this file true").

Last updated: 30 November 2026.

## Evening decisions

**30 November 2026.** The owner authorizes Codex and its subagents to push branches and open pull requests. The owner alone merges, approves spending or a paid service, changes production (including applies, deployments and servers), and authorizes publication beyond a PR. Keep credentials and personal details out of commits, PRs and logs.

| When | What the owner can decide | Recommendation and what it unlocks |
|---|---|---|
| First | [CI #14](https://github.com/globalens/GlobaLens/pull/14) and the GitHub settings | Review and merge CI first, then require `ci-ok` on main with the merge queue and install Renovate for this repo. GitHub shows main unprotected. The failed Claude review is advisory in the workflow. Refresh its private token if you want that review before merge. |
| Product | [Data #16](https://github.com/globalens/GlobaLens/pull/16) and [shell #22](https://github.com/globalens/GlobaLens/pull/22) | Review the publisher fence line by line. Keep the write limits and measure split stamps over a longer local run before changing freshness or shard layout. Merge after conflicts and checks are resolved. The shell can be reviewed now. Confirm headers, unknown-story routing and preview URLs on an owner-authorized Cloudflare preview before accepting ADR-0006. |
| Infrastructure review | [Storage #19](https://github.com/globalens/GlobaLens/pull/19) and [node #21](https://github.com/globalens/GlobaLens/pull/21) | Accept the infra workspace and policy checks, and prepare a protected CI apply workflow. Prefer one worker pending a measured memory budget including the publisher. These choices unblock integration of the node and buckets. |
| Device | Name an available mid-range Android phone and confirm access for a measured run | Prefer a phone already available. This settles Q2, allows final sign-off on the P1 note and unlocks the renderer decision, ADR-0002 and the phase tag. |
| Before hosting | Enable R2, escrow bootstrap keys, authorize the one-time bootstrap and protected CI storage apply, set up Healthchecks.io and approve the OVH order | Wait for a working local read path and the exact monthly quote against §14. R2 needs a card even inside its free allowance. These steps unlock the hosted checks, rebuild rehearsal, spend panel and seven-day soak. Keep the no-domain decision. |
| At close | Review the kernel, polish and measured gates, record the explain-back, authorize the tag, devlog and other public artifacts | Authorize release once P1 §11 and the every-phase checklist have evidence. |

Drafts [#23](https://github.com/globalens/GlobaLens/pull/23) and [#24](https://github.com/globalens/GlobaLens/pull/24) are with engineering. Bring them here for merge when their checks pass.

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

GitHub snapshot on 30 November. Only #14 reports check runs. The other PRs need checks on their integrated heads after CI lands.

| PR | Task | Current evidence |
|---|---|---|
| [#14](https://github.com/globalens/GlobaLens/pull/14) | 5, CI | `ci-ok` passed. Its dependencies are the affected checks, full tests, zizmor and OSV. Claude review runs independently and failed. |
| [#16](https://github.com/globalens/GlobaLens/pull/16) | 11, data plane | Conflicts with main. Its ledger contains local-store replay and live-feed measurements. Late streams exceeded the planned write ceilings and some hourly title objects exceed one Lens read allowance. |
| [#19](https://github.com/globalens/GlobaLens/pull/19) | 6, storage | Includes the protected buckets and source/plan policies. Its runbook defers the private exports bucket to P2, but the P1 rebuild needs a private backup destination. |
| [#21](https://github.com/globalens/GlobaLens/pull/21) | 7, paid node | Compose has the poller and two workers. The publisher service, its measured memory limit and the R2 object store still need integration. |
| [#22](https://github.com/globalens/GlobaLens/pull/22) | 12, shell | Has the static export, first-paint SVG and feed status. Showing real place-specific headlines still needs layers and the Lens. |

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

### Phase 1 acceptance

At main commit `4c8bb30`, the uncached `mise run check` passed with the private fixture week enabled. The SQL suite passed on disposable PostgreSQL 18. The desktop summary was recalculated from its saved run files.

Use [the six P1 gates and close checklist](docs/design/p1.md#11-definition-of-done). Each gate is open.

| Gate | Evidence still needed |
|---|---|
| Both streams | Public seven-day freshness results for each stream. A local replay or short live sample exercises the producer only. |
| CI and rebuild | Required `ci-ok`, production history through CI, restore of ledger and provenance from private exports after an in-place rebuild. |
| Static site, basemap and cost | Hosted export, measured month-to-date bill, verified range reads and map fallback. |
| First paint and bytes | Browser timings, mobile data accounting, per-update bytes and cold title reads across the specified random places. |
| Lens | A reader can rotate to a covered place, distinguish points from areas, read deduplicated titles and open their sources. |
| Render decision | The checked-in desktop measurements reproduce with `node lab/p1-render/tools/summarise.mjs desktop`. The reference phone, measured mobile runs and ADR-0002 are outstanding. |

## What's next

1. Integrate CI first. Reconcile each branch with main in its own checkout, carry #16's publisher rule into `AGENTS.md`, and run the whole gate on the revised head. Resolve #14's minimatch exception before it expires on 14 December.
2. In parallel, exercise the publisher-to-browser path locally. Check the actual Arrow schemas, correct feed failure/retry behaviour, range reads for large title objects, multilingual text direction, and point versus area rendering. Use the shell and producer PR heads while their merges wait. Build layers, the Lens and controls in that order.
3. Finish the basemap pins, provenance, dual-architecture build support and the overzoom check on a separate branch. Confirm the asset bytes before changing pins.
4. Join the publisher, object store and node, measure their combined memory use, and make the private backup/restore path testable. Author the CI workflows as code. Hosted measurements, deploy, rebuild and the soak follow owner authorization.
5. Finish the pages, cost panel and close checklist. Resolve translated record-ID collisions before introducing P2's article uniqueness constraint.

**Tool choices for this handoff.** Keep the existing desktop spike, publisher fixtures and static shell. They can prove the interfaces locally. Cloudflare documents a [local public bucket endpoint](https://developers.cloudflare.com/r2/buckets/public-buckets/) for HTTP behaviour. Live headers, routing, range responses and costs still need a hosted check. Use [GitHub required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) as the shared merge gate. In Codex, run the reviewed `mise run check` before calling work verified and record the command and any skips in the PR. The Claude production guard and stop hook run only in Claude. Codex follows the same production restrictions explicitly. Restrict production credentials to protected environments; a local command hook alone cannot enforce them across tools.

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

## How to work here

- **Think before you build.** For each task, read the plan and the phase's design note. Then look for a better way:
  - a newer tool, library or platform feature;
  - an open-source project that already solves the problem;
  - a simpler design.

  The plan is the default, not a cage. Decide what is best for the project, say why, and record it. A new dependency or service needs an ADR; a change of plan needs a plan revision pull request. The owner approves both.
- **Done means verified.** `mise run check` passes, the task's tests and evals pass, and the pull request says what was checked and how. Never report a result you did not run.
- **The owner decides** merges, money, production changes and publication beyond pull requests. Agents may push branches and open PRs. Keep one task per PR.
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
3. Take the first step in "What's next" that is not the owner's. State the files, tests and alternatives before writing code. Use a separate checkout or disjoint files for each parallel writer.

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
