# Phase 2 · The news reader

## Resume here · 3 December 2026

The Phase 1 handoff has merged. [The current design](docs/design/p2.md) and [layout decision](docs/adr/0032-reader-layout.md) describe the Front Page reader. Two reviewers tried Atlas, Observatory and Front Page on the frozen edition. Both chose Front Page. The globe stays above a newspaper with named locations, grouped originals, source languages and an explicit map action.

Review the open branches in order using merge commits. Each targets main.

1. [#90 · Story grouping and replay](https://github.com/globalens/GlobaLens/pull/90)
2. [#91 · Map and place search](https://github.com/globalens/GlobaLens/pull/91)
3. [#92 · Offline translation and the publication path](https://github.com/globalens/GlobaLens/pull/92)
4. [#94 · Spatial selection kernel](https://github.com/globalens/GlobaLens/pull/94). The owner reviews the kernel and its [walkthrough](packages/lens/src/kernel/WALKTHROUGH.md) line by line.
5. [#93 · Reader integration](https://github.com/globalens/GlobaLens/pull/93)

The integration branch includes all four prerequisites. A local merge simulation checks that applying the five PRs in order produces the integration tree. Read headlines on the phone opens the full newspaper in one tap. The middle drawer keeps a map and a reading column together. Picking a city starts with the same geographic radius on phone and laptop. Search also offers an opt-in nearest-city lookup. The browser matches the device position locally and uses the catalogue city coordinates for navigation and sharing. The initial visit still opens from the time zone without requesting permission. Changing drawer height preserves the current article batch, source disclosure and geographic selection. Browser Back restores the query, place and focused worldwide result. Replay and the newspaper show the same available collection range.

The private reader review contains the three visual prototypes, before-and-after phone and laptop images, fresh visitor notes, verified geographic openings, translation coverage and interleaved performance traces against Phase 1. The geography and translation audit checks the actual published title objects against the approved private catalogue. Most non-English headlines in the sampled openings still have only their original. Linux and macOS have separate synthetic newspaper screenshot references. A local Firefox/Orca session announced the landmarks, skip links and search field.

Private images, edition data and timing observations are in the primary checkout under `.local/review/phase2-reader`. Build the web export, then use `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>` to serve the local edition with search and share data. Machine translation runs on local CPU. The private `translations-reviewed-openings-v2/reader-plane` directory contains the published replay, verified search index and individually reviewed results. The adjacent audit lists model, outlet-policy and translation-quality exclusions. A blind French sample found meaning changes even among perfect round trips, so forward/back agreement alone does not qualify an English line for display.

**Owner hosting decision.** Approve a public, rights-cleared frozen edition first. Serve the existing static site on the free workers.dev address and its immutable map and data objects from the planned range-capable bucket within the free allowance. The current PMTiles file exceeds the Workers static asset size limit, and that asset server answers range requests with the whole file. Decide whether to enable the bucket for this preview. [Static asset limits](https://developers.cloudflare.com/workers/platform/limits/) · [Range support](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)


**Integration checks.** The full local suite passed, including PostgreSQL publication histories and Docker. The reader also passed Chromium, Firefox and WebKit interaction checks and the local static-host routing tests. First desktop headlines arrived earlier than in Phase 1 with comparable frame delivery during drags. The throttled phone was close to Phase 1, with small startup differences in both directions across runs. Physical handset performance is still open. A keyboard user can return from a map pin to the originating headline, phone readers can swipe the drawer handle, and long originals scroll inside their map cards while leaving the selected point visible. Mapped distances refer to places mentioned in a report. Explicit municipal decisions can lead the local newspaper. A compact map card carries its low-detail notice inside the card, and the phone masthead leaves more room for filtered headlines. Worldwide search groups matching wire copies and keeps each publisher and its collection-hour replay. The full phone newspaper fills the space below the masthead. Regional counts and the map key show the sampled collection times. The private evidence index and draft #93 record the latest independent visitor rounds and verification. Check the five PR heads before merging in order.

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
