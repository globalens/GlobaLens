# Phase 2 · The news reader

## Resume here · 3 December 2026

The Phase 1 handoff has merged. [The current design](docs/design/p2.md) and [layout decision](docs/adr/0032-reader-layout.md) describe the Front Page reader. Two reviewers tried Atlas, Observatory and Front Page on the frozen edition. Both chose Front Page. The globe stays above a newspaper with named locations, grouped originals, source languages and an explicit map action.

Review the open branches in order using merge commits. Each targets main.

1. [#90 · Story grouping and replay](https://github.com/globalens/GlobaLens/pull/90)
2. [#91 · Map and place search](https://github.com/globalens/GlobaLens/pull/91)
3. [#92 · Offline translation and the publication path](https://github.com/globalens/GlobaLens/pull/92)
4. [#94 · Spatial selection kernel](https://github.com/globalens/GlobaLens/pull/94). The owner reviews the kernel and its [walkthrough](packages/lens/src/kernel/WALKTHROUGH.md) line by line.
5. [#93 · Reader integration](https://github.com/globalens/GlobaLens/pull/93)

The first four branches passed GitHub `ci-ok` and CodeQL on their recorded heads. The integration branch carries the map, offline publication, kernel and reader changes. Independent visitors found issues with place navigation, pins, shared editions and phone replay. The portrait timeline now sits between the map and the newspaper, and city names use the map’s label-placement engine. Search ranking promotes nearby headlines that explicitly name the selected city in geographic context. The frozen opening captures are `before-desktop.png`, `after-desktop.png`, `before-phone.png` and `after-phone.png` in the private review directory. Linux and macOS have separate synthetic newspaper screenshot references. A local Firefox/Orca session announced the landmarks, skip links and search field.

The phone now restores the originating headline and scroll position when a reader closes its map pin. Back and Forward restore searched places. A shared frozen view opened the same ordered Spanish headlines on phone and laptop. Adjusting the newspaper or opening Timeline preserves the geographic ring. The pinned story keeps its location note above the headline when the phone newspaper expands. The private visit reports and replay readbacks live beside the screenshots. Resume with the independent phone and laptop visits, hosted checks and the startup comparison. The desktop globe kept pace with the previous reader in a measured drag. Throttled-phone startup was slower in paired measurements. Only the owner merges.

Private images, edition data and timing observations are in the primary checkout under `.local/review/phase2-reader`. Build the web export, then use `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>` to serve the local edition with search and share data. Machine translation runs on local CPU. The private `translations-reviewed-openings-v2/reader-plane` directory contains the published replay, verified search index and individually reviewed results. The adjacent audit lists model, outlet-policy and translation-quality exclusions. A blind French sample found meaning changes even among perfect round trips, so forward/back agreement alone does not qualify an English line for display.

**Owner hosting decision.** Approve a public, rights-cleared frozen edition first. Serve the existing static site on the free workers.dev address and its immutable map and data objects from the planned range-capable bucket within the free allowance. The current PMTiles file exceeds the Workers static asset size limit, and that asset server answers range requests with the whole file. Decide whether to enable the bucket for this preview. [Static asset limits](https://developers.cloudflare.com/workers/platform/limits/) · [Range support](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)


**Integration checks.** The full local suite passed after Docker recovered, including PostgreSQL publication histories and the container tests. The browser suite exercises the actual painted point after clearing a topic. Worldwide search now keeps the publisher link separate from replay at the collection hour, shows both local and UTC time when they differ, and restores the results and focus on Back. A frozen phone edition identifies itself as an archive during playback. Resume with the next independent visit, the paired first-headline benchmark and the exact-head GitHub checks on draft #93.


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
