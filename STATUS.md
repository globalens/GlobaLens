# Phase 2 · The news reader

## Resume here · 3 December 2026

The Phase 1 handoff has merged. [The current design](docs/design/p2.md) and [layout decision](docs/adr/0032-reader-layout.md) describe the Front Page reader. Two reviewers tried Atlas, Observatory and Front Page on the frozen edition. Both chose Front Page. The globe stays above a newspaper with named locations, grouped originals, source languages and an explicit map action.

The working branches target main. Review [story grouping and replay](https://github.com/globalens/GlobaLens/pull/90), [map and search places](https://github.com/globalens/GlobaLens/pull/91), [offline machine translations](https://github.com/globalens/GlobaLens/pull/92), then [reader integration](https://github.com/globalens/GlobaLens/pull/93). A separate Lens kernel branch is testing the selection cost on a wide ring. Its walkthrough and owner review will precede integration.

The first independent visitor pass found stale rows after switching cities, missing labels on the whole planet, unclear topic counts and a replay clock that obscured when reports were collected. The integration branch has corrections under test. Resume with the pending map and translation branch updates, topic markers, a fresh export, independent device visits and final hosted checks. Private images and timings are in the primary checkout under `.local/review/phase2-reader`. Build the web export, then use `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>` to serve the local edition with its search and share data.

**Owner hosting decision.** Approve a public, rights-cleared frozen edition first. Serve the existing static site on the free workers.dev address and its immutable map and data objects from the planned range-capable bucket within the free allowance. The current PMTiles file exceeds the Workers static asset size limit, and that asset server answers range requests with the whole file. Decide whether to enable the bucket for this preview. [Static asset limits](https://developers.cloudflare.com/workers/platform/limits/) · [Range support](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)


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
