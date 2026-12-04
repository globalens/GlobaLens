# Phase 2 · The news reader

## Resume here · 3 December 2026

The Phase 1 handoff has merged. [The current design](docs/design/p2.md) and [layout decision](docs/adr/0032-reader-layout.md) describe the Front Page reader. Two reviewers tried Atlas, Observatory and Front Page on the frozen edition. Both chose Front Page. The globe stays above a newspaper with named locations, grouped originals, source languages and an explicit map action.

Review the open branches in order using merge commits. Each targets main.

1. [#90 · Story grouping and replay](https://github.com/globalens/GlobaLens/pull/90)
2. [#91 · Map and place search](https://github.com/globalens/GlobaLens/pull/91)
3. [#92 · Offline translation and the publication path](https://github.com/globalens/GlobaLens/pull/92)
4. [#94 · Spatial selection kernel](https://github.com/globalens/GlobaLens/pull/94). The owner reviews the kernel and its [walkthrough](packages/lens/src/kernel/WALKTHROUGH.md) line by line.
5. [#93 · Reader integration](https://github.com/globalens/GlobaLens/pull/93)

The first four branches passed GitHub `ci-ok` and CodeQL on their current heads. The integration branch includes the isolated kernel, final map and offline publication changes. Four independent visitor rounds led to fixes for search and map navigation, cross-edition history, landscape controls, the half-open phone newspaper and timeline explanations. The phone now reveals the globe for playback, carries Pause in the masthead, and can return directly from the half-open paper to the map. The interactive canvas fits the area left by the newspaper. The frozen-day screenshots are `before-desktop.png`, `after-desktop.png`, `before-phone.png` and `after-phone.png` in the private review directory. The repository check passed after the gesture fix. The local Firefox/Orca session announced the landmarks, skip links and search field. Linux and macOS have separate synthetic newspaper screenshot references.

Resume with two consecutive clean independent visits and exact-head hosted checks for integration. Matched cold startup on the throttled phone improved, while the desktop and touch frame delivery still need comparison after the last optimizations. The reopened work is local and on draft branches; only the owner merges.

Private images, edition data and timing observations are in the primary checkout under `.local/review/phase2-reader`. Build the web export, then use `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>` to serve the local edition with search and share data. Machine translation runs on local CPU. The private `translations-reviewed-openings-v2/reader-plane` directory contains the published replay, verified search index and individually reviewed results. The adjacent audit lists model, outlet-policy and translation-quality exclusions. A blind French sample found meaning changes even among perfect round trips, so forward/back agreement alone does not qualify an English line for display.

**Owner hosting decision.** Approve a public, rights-cleared frozen edition first. Serve the existing static site on the free workers.dev address and its immutable map and data objects from the planned range-capable bucket within the free allowance. The current PMTiles file exceeds the Workers static asset size limit, and that asset server answers range requests with the whole file. Decide whether to enable the bucket for this preview. [Static asset limits](https://developers.cloudflare.com/workers/platform/limits/) · [Range support](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)


**Integration checks.** GitHub accepted the updated draft head, but registered no check suite on several successive pushes or after reopening the draft. The repository reports Actions enabled and both workflows active. The current credential cannot read organization Actions policies. If a fresh push continues to produce no workflow run, the owner should check the organization Actions policy and repository Actions notices before merging. A successful local suite cannot supply the missing hosted checks.

## Phase 1 handoff history

The frozen reader shows original-language coverage on the globe, with a keyboard Lens, phone drawer, source credits, freshness and cost pages. Local replays exercise publication, report delivery and recovery. Public seven-day performance, physical Android measurements and a hosted rebuild remain open. [Acceptance criteria](docs/design/p1.md#11-definition-of-done)

## Resume here · 2 December 2026

Start from the [merged CI foundation](https://github.com/globalens/GlobaLens/pull/31) at `a2e152e`. Review and merge in this order using **Create a merge commit**. Each PR targets main and lists its predecessors. Leave each old PR open until all its replacement pieces land. The PRs are drafts because marking them ready triggers subscription-backed review. Decide on that review before marking ready.

| Order | Review |
|---|---|
| 1 | [#83 · Lens mathematics](https://github.com/globalens/GlobaLens/pull/83) — owner line-by-line review |
| 2 | [#85 · Interactive reader and responsive polish](https://github.com/globalens/GlobaLens/pull/85) |
| 3 | [#84 · Storage, private exports and CORS](https://github.com/globalens/GlobaLens/pull/84) |
| 4 | [#86 · Fenced publication and late arrivals](https://github.com/globalens/GlobaLens/pull/86) — owner line-by-line review |
| 5 | [#87 · Guarded node, reporting and recovery](https://github.com/globalens/GlobaLens/pull/87) |
| 6 | [#88 · Public reports and native hosting checks](https://github.com/globalens/GlobaLens/pull/88) |
| 7 | [#89 · Acceptance evidence and handoff](https://github.com/globalens/GlobaLens/pull/89) |

The reference is `6c265c7`. The final PR records the tree comparison. The longer history remains in [#26](https://github.com/globalens/GlobaLens/pull/26). Private fixtures and the frozen walkthrough stay in the owner's backup.

## What needs the owner

- Review the two kernel walkthroughs and the recorded reader tour. Independent UI and accessibility review comes next. The overlap fix uses CSS Grid and the existing Playwright suite.
- Name the Android device and decide the proposed C4 controls before collecting physical measurements. Decide the source-row identity proposal before Phase 2.
- Approve hosting, escrow, custodians and protected CI before the live soak and rebuild. Defer scheduled map artifacts until the reader lands. Keep release approval and production activation with the owner.
