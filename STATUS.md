# Phase 2 · The GlobaLens reader

## Resume here

The frozen reader opens near the visitor’s time-zone city. A shared link opens at the sender’s place and collection hour. Browser Back restores a worldwide search, its expanded sources, scroll position and focused replay button. Topic searches match whole words in spaced scripts, and pinned map cards identify the tagged place by a nearby city or coordinates.

The six reader PRs (#90–#95) are merged on main through `d81b674`.

Review the live ring counter on `codex/lens-instrument-kernel` and its [walkthrough](packages/lens/src/kernel/WALKTHROUGH.md) line by line. The kernel counts city-tagged reports and distinct outlet IDs and known languages across the loaded shards. The reader integration follows separately. Run the Playwright `lens-readout.spec.ts` gate for desktop and sixfold-throttled phone budgets, or `mise run bench:lens-selection -- --readout --production --data <frozen-cdn>` for the private edition.

The reader on `codex/lens-instrument` displays mapped reports, outlets, languages, loaded story groups and reports tagged only to surrounding regions. Every count covers the newest reports that phones and desktops share, so a shared link reads the same numbers on both; a desktop draws its older extra dots but does not count them. Map key explains the scope. Shift+P on a fresh landing or with the map focused, or Map key's Lens timing button, shows the p95 time from each changed camera sample to the numeric DOM update. The timed path excludes the headline fetch, browser paint and the worker's one-time preparation. For large windows a worker prepares outlet IDs once. The browser reuses the index on each turn. This avoided the queue behind MapLibre observed with a worker message on every camera change. Run the instrument and topic-map Playwright suites; the instrument suite generates a synthetic window past the worker threshold to run the worker and its deadline fallback. Local before/after timings and private milestone captures begin with `instrument-` under `.local/review/phase2-reader/`.

The existing typed-array positions serve both the cap and the map. Dense byte arrays count distinct outlet IDs and languages across the whole window. This adds no runtime dependency. The proposal to compare Rust/WASM on a reference Android remains open pending the handset choice.

## What needs the owner

- Review the new live ring kernel and its walkthrough line by line. The private visitor recordings are in the primary checkout under `.local/review/phase2-reader`.
- Choose the reference Android handset and C4 controls for physical measurements. Decide the pending source-row identity proposal. The public seven-day run and hosted rebuild still need hosting, escrow, custodians and protected CI.
- Approve a rights-cleared frozen edition and a range-capable bucket before public hosting. The current map exceeds the Workers static asset size limit. Spending, production changes and publication stay with the owner.

## How to verify

Run `mise run check` and `mise run web:check`. The Playwright reader-tools, topic-map, globe and front-page suites exercise history, search, compact cards and newspaper layout against synthetic headlines. The Linux phone reference accounts for whether the system has a Japanese font. Search uses Unicode letter, mark and number boundaries for spaced scripts and preserves literal queries in scripts commonly written without spaces. The history fix keeps the browser’s existing listener subscribed across collection-hour changes. Both fixes use the existing toolchain.

For the private replay, run `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>`. The reviewed edition lives under `.local/review/phase2-reader/translations-reviewed-openings-v2/reader-plane` in the primary checkout. English lines appear where a translation passed review. The adjacent audit records the exclusions. [Reader design](docs/design/p2.md) · [Layout decision](docs/adr/0032-reader-layout.md)
