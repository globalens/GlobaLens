# GlobaLens: status and plan

This is the source of truth for where the project stands and what comes next, for every agent and every person working on it.

- The rules are in [`AGENTS.md`](AGENTS.md).
- Read this file first, and update it at the end of every session (see "Keeping this file true").

Last updated: 30 November 2026.

## Evening decisions

**30 November 2026.** The owner authorizes Codex and its subagents to push branches and open pull requests. The owner alone merges, approves spending or a paid service, changes production (including applies, deployments and servers), and authorizes publication beyond a PR. Keep credentials and personal details out of commits, PRs and logs.

| Priority | Owner action | Why / recommendation |
|---|---|---|
| Tonight | Review [#31 into #14](https://github.com/globalens/GlobaLens/pull/31), then [#14 into main](https://github.com/globalens/GlobaLens/pull/14). Enable required `ci-ok`, merge queue and Renovate. | Unlocks CI for the other branches. #31 removes the expiring exception and passed `ci-ok`. The Claude review token is optional for this gate. |
| Product | Review the [publisher fence](https://github.com/globalens/GlobaLens/pull/16) and [Lens cap math](https://github.com/globalens/GlobaLens/pull/33) line by line. | Keep the write limits while we measure late arrivals. Approve [the source-row identity revision](https://github.com/globalens/GlobaLens/pull/32) before P2 to preserve distinct articles. |
| Integration | Review the stacked PRs below, child before parent. | Accept the protected CI apply path. Prefer one worker with the planned host swap. The local signed R2 replay finished cold and after publisher restart with swap enabled. Disabling swap killed the publisher at the same limits. Verify swap, sustained throughput and headers on the chosen VPS before the soak. [Transfer measurements](https://github.com/globalens/GlobaLens/pull/46) |
| Device | Name a mid-range Android phone you own or can borrow and confirm access. | Unlocks the phone spike, final P1 design sign-off and renderer decision. |
| Before hosting | Approve the R2 card and key escrow, bootstrap, protected CI apply, free Healthchecks.io and the OVH order. | VPS-1 is $5.35/month without commitment in the US catalog *(research, 30 November)*. Confirm US West stock and checkout total. The actual VPS image, restore and first boot still need an owner-approved drill. Unlocks the hosted seven-day soak. [OVH US catalog](https://api.us.ovhcloud.com/v1/order/catalog/public/vps?ovhSubsidiary=US) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [Healthchecks.io](https://healthchecks.io/pricing/) |
| At close | Review polish and explain the kernel, then authorize release artifacts and tag. | Publish after P1 §11 and the every-phase checklist pass. |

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

GitHub snapshot on 30 November. The basemap build on #30 and `ci-ok` on #31 passed on GitHub. Run the shared checks on each integrated head once CI lands on main. #26 holds this status update.

| PR | Task | Current evidence |
|---|---|---|
| [#14](https://github.com/globalens/GlobaLens/pull/14) | 5, CI | `ci-ok` passed. Its dependencies are the affected checks, full tests, zizmor and OSV. Claude review runs independently and failed on #14. [#31](https://github.com/globalens/GlobaLens/pull/31) updates the lint dependencies and removes the minimatch exception. |
| [#16](https://github.com/globalens/GlobaLens/pull/16) | 11, data plane | Conflicts with main. Late streams exceeded the planned write ceilings and some hourly title objects exceed one Lens read allowance. [#27](https://github.com/globalens/GlobaLens/pull/27) resumes oversized title objects. [#37](https://github.com/globalens/GlobaLens/pull/37) loads point and area shards within the tested mobile budgets. Hosted CORS and late-arrival write limits remain open. |
| [#19](https://github.com/globalens/GlobaLens/pull/19) | 6, storage | Includes the protected buckets and source/plan policies. Its runbook defers the private exports bucket to P2, but the P1 rebuild needs a private backup destination. [#29](https://github.com/globalens/GlobaLens/pull/29) defines it and passes local validation. |
| [#21](https://github.com/globalens/GlobaLens/pull/21) | 7, paid node | [#38](https://github.com/globalens/GlobaLens/pull/38) adds bucket-scoped R2 clients. A disposable database and loopback S3 server exercised both feeds from raw object to published pointer. [#40](https://github.com/globalens/GlobaLens/pull/40) measures the poller, workers and actual publisher together on local arm64, plus the SDK's startup overhead separately. [#45](https://github.com/globalens/GlobaLens/pull/45) wires the guarded publisher and role-specific credentials in the normal node entrypoints. [#44](https://github.com/globalens/GlobaLens/pull/44) rehearses a fresh ledger restore. [#46](https://github.com/globalens/GlobaLens/pull/46) measures signed transfers cold and after restart. [#47](https://github.com/globalens/GlobaLens/pull/47) rehearses the OVH request and its task receipt offline. The protected workflow, in-place reinstall and hosted acceptance remain open. |
| [#22](https://github.com/globalens/GlobaLens/pull/22) | 12–14, shell and reader | [#28](https://github.com/globalens/GlobaLens/pull/28) handles stalled refresh and invalid timestamps. [#34](https://github.com/globalens/GlobaLens/pull/34) fixes an intermittent CSP browser test. [#35](https://github.com/globalens/GlobaLens/pull/35) serves real HTTP ranges in local preview. [#36](https://github.com/globalens/GlobaLens/pull/36) decodes point and area columns in the browser. [#39](https://github.com/globalens/GlobaLens/pull/39) connects the actual globe to the city Lens and expandable area headlines. [#42](https://github.com/globalens/GlobaLens/pull/42) adds freshness, language controls and shared views. [#43](https://github.com/globalens/GlobaLens/pull/43) adds bounded title reuse, settled-list motion and unknown-language isolation. The sparse first-page regression passes at `ca982ca`. A real replay retained the Kyiv camera and returned the selected original languages without refetching points. [#48](https://github.com/globalens/GlobaLens/pull/48) adds the public source inventory and privacy data map. Review feature-only comparison branches as their prerequisites land. |
| [#32](https://github.com/globalens/GlobaLens/pull/32) | Plan revision 10 | The private fixture week confirms that multiple distinct articles can share an upstream record ID. The proposed key preserves the source occurrence through ingestion, joins and evaluation. A PostgreSQL replay checked retry and stream isolation. |
| [#33](https://github.com/globalens/GlobaLens/pull/33) | 14, Lens kernel | Spherical membership verified against independent distance calculations at poles, the date line and ordinary positions. The kernel and walkthrough await owner review. |

### ADR numbers already claimed

| Number | Claimed by |
|---|---|
| 0011 | #14 |
| 0012 | #16 |
| 0003, 0013 | #19 |
| 0014, 0015 | #21 |
| 0006, 0016 to 0020 | #22 |
| 0021 | #23 (task 18) |

0022 is on #36 for browser Arrow decoding, 0023 is on #39 for the globe runtime and 0024 is on #38 for the R2 worker client. 0025 is on #45 for first publication on the paid node. 0026 is on #44 for the private sequence-preserving checkpoint. 0027 is on #47 for the OVH rebuild contract.

### Draft pull requests

This is unfinished work, pushed so that any agent can continue it.

- **[#23](https://github.com/globalens/GlobaLens/pull/23), basemap.** [#30](https://github.com/globalens/GlobaLens/pull/30) completes the local build, verified pins, geometry aliases and provenance. Both archive builds matched. Chromium exercised the zoom seam and single-source fallbacks. The hosted build passed. Merge the child before the draft parent after reviewing the pins and ADR-0021. Add `basemap.yml` to #14’s workflow inventory when integrating. The reviewed archives are also preserved in the project’s private local fixture cache. R2 delivery and app-level rendering remain open.
- **[#24](https://github.com/globalens/GlobaLens/pull/24), uv's rolling `exclude-newer`.** It lets Renovate's PyPI updates lock, and touches ADR-0001, ADR-0008, `pyproject.toml` and `uv.lock`. It waits for #14. Then it needs a rebase and the two small edits listed in its description.

### Phase 1 acceptance

At main commit `4c8bb30`, the uncached `mise run check` passed with the private fixture week enabled. The full `mise run test` passed, including both the migration and worker crash-history suites on disposable PostgreSQL 18. The desktop summary was recalculated from its saved run files. A local Chromium decode of the publisher's compressed Arrow streams matched PyArrow for points, areas and titles. #27's full database suite also passed. #35's preview served exact slices of a real PMTiles archive and a country title object. Local replay of the point-window loader stayed within the mobile point and increment budgets across two complete days. Historical pointers for those incremental passes were reconstructed from the preserved manifests. The final pointers came from the publisher. Hosted delivery and mobile interaction still need measurement.

Use [the six P1 gates and close checklist](docs/design/p1.md#11-definition-of-done). Each gate is open.

| Gate | Evidence still needed |
|---|---|
| Both streams | Public seven-day freshness results for each stream. A local replay or short live sample exercises the producer only. |
| CI and rebuild | The local primary published both streams through signed TLS and advanced after restart. A separate restore preserved all four tables and resumed above a burned sequence. Required `ci-ok`, protected production history and an actual in-place rebuild from private exports remain open. |
| Static site, basemap and cost | Hosted export, measured month-to-date bill, verified range reads and map fallback. |
| First paint and bytes | Browser timings, mobile data accounting, per-update bytes and cold title reads across the specified random places. |
| Lens | Verify coverage, deduplication and country grouping on the integrated release candidate across places, languages and gesture/keyboard interactions. Local city and country source-link checks passed. |
| Render decision | The checked-in desktop measurements reproduce with `node lab/p1-render/tools/summarise.mjs desktop`. The reference phone, measured mobile runs and ADR-0002 are outstanding. |

In the #39 integration, Chromium rendered the pinned geography and linked city headlines from a frozen feed replay. An independent check opened a city source and a country source, intercepting each navigation before it left the test. The country titles were first requested when the group opened. A large hourly title object resumed on the next explicit read and produced a linked original. The probes checked headline language and text direction. [#41](https://github.com/globalens/GlobaLens/pull/41) records cold-settle byte distributions for random places and observed locations on the frozen mobile point window. Physical-device timing and hosted behavior remain open.

The #45 local gates include a frozen-week repository check and both image architectures. Its isolated Compose network exercises the same production entrypoints against synthetic HTTPS GDELT, private S3 and a public pointer. The suite follows both streams into the ledger, verifies the public manifest digest and observes the ping after commit. The guard refuses a database behind the visible sequence. In #44 two independent restores of the same synthetic archive preserve all four tables; corruption, mismatched pointers and conflicting seeds roll back. The lead reran both restore scenarios against disposable PostgreSQL. The lead also repeated the #46 restart workload with the node images built from the #45 head. Both streams completed across two sealed hours and every referenced output passed its content check. The same RAM caps without swap failed in a transfer replay and in a folder replay on the newer image. The measured difference cannot be attributed to the SDK alone. #47’s offline rebuild model distinguishes a provider task receipt from guest recovery, retains ambiguous requests and requires a fresh, matching publication. The lead reran its unit tests. No provider account or production node was used.

On #43 the lead replayed Kyiv with its stored camera and language. Switching among Ukrainian, all languages, English and Arabic returned the correct language on every settled row. Switching back to All made no new title or index requests. The browser kept its point objects across every switch. #48 builds credits from the PostgreSQL seed’s source registry and explains actual browser requests, including the wide-view basemap fallback. The standard Chrome desktop/phone suite passed; the optional bundled Chromium run exposed a timing race in the older SVG fade simulation. The desktop timing follow-up covers that regression.

### Integrating the open branches

A local checkout combining the seven original PRs and their follow-ups through #36 passed the uncached `mise run check` with the private week. The same checkout passed the full `mise run test`, including the database, worker and disposable node suites, and `mise run web:check`. The two clean exports matched byte for byte and the shipped fonts passed the full fixture-week coverage check. Desktop Chrome and its mobile viewport passed the export's browser suite with one intentional skip. These results cover the assembled shell before the new globe and Lens were connected. The resolved rehearsal is preserved on the local branch `codex/local-p1-integration-rehearsal`. The shared branches still need these resolutions as they land.

- Preserve the thin `CLAUDE.md` pointer on main and carry #16's publisher-fence rule into `AGENTS.md`.
- Combine root check scripts, Turbo inputs, mise tasks and package exports from both parents. Regenerate the lockfiles from the resulting manifests.
- When the basemap joins CI, include `basemap.yml` in the tested workflow inventory. When #21 joins CI, its `db/Dockerfile` becomes the PostgreSQL pin that Renovate tracks. The SQL test builds that file. Retire the custom scanner for the former Python pin and test this relationship.
- When #24 joins CI, reconcile the Renovate description and ADR-0011 with uv's rolling release cutoff.

## What's next

Keep the globe and original-language Lens as the first release. Prioritize a reader's trip from a place to its sources, including the physical-phone test, before commissioning the node. The later Exposure work already has a validation gate against an attention-only baseline and a fallback if that comparison fails. Preserve that gate before investing in the longer historical replay and launch features. Revision 10 in #32 brings one later decision forward because the current source files already disprove the proposed article identity.

1. Integrate CI first. Reconcile each branch with main in its own checkout, carry #16's publisher rule into `AGENTS.md`, and run the whole gate on the revised head. Use #31 to retire the exception before it expires on 14 December.
2. Recheck the combined task 15 controls on the release candidate and a physical phone. #43 now clears a previous result when the next byte-limited page has no headlines. The same case on desktop and phone can continue into the requested language.
3. Recheck the integrated basemap fallback, headline byte budget and font/JS budgets on the eventual main-based head. Run the preregistered physical-phone measurements with the reference device.
4. Review the transfer-inclusive cold/restart capacity results in #46. Implement a conditional `now.json` update for delayed writes and obtain kernel review. Build private checkpoint transfer and durable CI coordination around #44 and #47. The US VPS API takes a first-boot Bash script. Verify the backup, public pointer and boot receipts before proceeding past reinstall. Hosted measurements, deploy, rebuild and the soak follow owner authorization.
5. Finish the public operational stats, cost panel, generated README status and close checklist. Use verified provider bills for actual spend. Keep missing or partial billing data explicit. Apply the reviewed identity decision in #32 before introducing P2’s article uniqueness constraint.

**Tool choices for this handoff.** Keep the desktop spike, publisher fixtures and static shell. Exercise HTTP ranges locally with #35. Cloudflare's [public bucket documentation](https://developers.cloudflare.com/r2/buckets/public-buckets/) describes the rate-limited, uncached `r2.dev` endpoint. Hosted checks must still cover headers, routing, range responses and cost. Use [GitHub required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) as the shared merge gate. In Codex, run the reviewed `mise run check` before calling work verified and record the command and any skips in the PR. The Claude production guard and stop hook run only in Claude. Codex follows the production restrictions explicitly. Keep production credentials in protected CI environments.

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
