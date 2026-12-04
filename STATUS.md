# Phase 2 · The GlobaLens reader

## Resume here

The frozen reader opens near the visitor’s time-zone city. A shared link opens at the sender’s place and collection hour. Browser Back restores a worldwide search, its expanded sources, scroll position and focused replay button. Topic searches match whole words in spaced scripts, and pinned map cards identify the tagged place by a nearby city or coordinates.

Start with the five draft PRs below. All target main. Use **Create a merge commit** in this order and check `ci-ok` and CodeQL on each current head. Marking a draft ready can trigger subscription-backed review.

1. [#90 · Story grouping and replay](https://github.com/globalens/GlobaLens/pull/90)
2. [#91 · Map and place search](https://github.com/globalens/GlobaLens/pull/91)
3. [#92 · Reviewed English translations on CPU](https://github.com/globalens/GlobaLens/pull/92)
4. [#94 · Spatial selection kernel](https://github.com/globalens/GlobaLens/pull/94)
5. [#93 · Integrated reader](https://github.com/globalens/GlobaLens/pull/93)

The follow-up based on #93 mixes outlets and puts readable originals and reviewed English lines first. An empty ring offers the nearest mapped report in the loaded coverage outside the ring. The report’s language and collection window follow the current selection.

## What needs the owner

- Review #94 and its [kernel walkthrough](packages/lens/src/kernel/WALKTHROUGH.md) line by line, then merge the series. The private visitor recordings are in the primary checkout under `.local/review/phase2-reader`.
- Choose the reference Android handset and C4 controls for physical measurements. Decide the pending source-row identity proposal. The public seven-day run and hosted rebuild still need hosting, escrow, custodians and protected CI.
- Approve a rights-cleared frozen edition and a range-capable bucket before public hosting. The current map exceeds the Workers static asset size limit. Spending, production changes and publication stay with the owner.

## How to verify

Run `mise run check` and `mise run web:check`. The Playwright reader-tools, topic-map, globe and front-page suites exercise history, search, compact cards and newspaper layout against synthetic headlines. The Linux phone reference accounts for whether the system has a Japanese font. Search uses Unicode letter, mark and number boundaries for spaced scripts and preserves literal queries in scripts commonly written without spaces. The history fix keeps the browser’s existing listener subscribed across collection-hour changes. Both fixes use the existing toolchain.

For the private replay, run `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>`. The reviewed edition lives under `.local/review/phase2-reader/translations-reviewed-openings-v2/reader-plane` in the primary checkout. English lines appear where a translation passed review. The adjacent audit records the exclusions. [Reader design](docs/design/p2.md) · [Layout decision](docs/adr/0032-reader-layout.md)
