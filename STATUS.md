# Phase 2 · The GlobaLens reader

## Resume here · 10 December

The owner merged #90–#95. Start from main at `d81b674`. The next review is [#96 · Lens readout kernel](https://github.com/globalens/GlobaLens/pull/96), which needs the owner’s line-by-line review. [#97 · Screen fit and geographic names](https://github.com/globalens/GlobaLens/pull/97) builds on the merged reader. The private before/after captures and timing runs are under `.local/review/phase2-reader/dec10`.

## How to work here

The panoramic layout uses the reader’s existing CSS and MapLibre canvas. At wide aspect ratios the newspaper scrolls beside the globe. Both panes can use the full height. The centre and geographic aperture survive resizing. Deck’s MapLibre adapter needs the style to finish loading before it can insert its point group beneath place labels. Register it on idle when sources are pending. The map uses custom controls, so the stock control stylesheet and sprites can be omitted.

The reader uses the cartography it already credits. When the rendered map has no place name, a static Natural Earth tile can identify an ocean, sea, island or country. The city catalogue and name tiles also work with the static globe. The browser needs no geocoding service or new library. The coordinate and browser checks are in `geographic-name.test.ts` and `geographic-name.spec.ts`.

## What needs the owner

- Review #96 and its [kernel walkthrough](packages/lens/src/kernel/WALKTHROUGH.md) line by line.
- For more reviewed English lines, use the existing pinned CPU models and private review worksheet on the next batch of eligible headlines that visitors actually see. Draft exact-title adequacy labels and ask the owner to spot-check names, numbers and meaning in languages they read. Keep failed or unreviewed pairs unpublished. This uses the existing Mac with no API fees or new service, plus review time. The private opening audit identifies which publishers need a fresh policy check before drafting.
- Choose the reference Android handset and C4 controls for physical measurements. Decide the pending source-row identity proposal. The public seven-day run and hosted rebuild still need hosting, escrow, custodians and protected CI.
- Approve a rights-cleared frozen edition and a range-capable bucket before public hosting. The current map exceeds the Workers static asset size limit. Spending, production changes and publication stay with the owner.

## How to verify

Run `mise run check` and `mise run web:check`. The Playwright reader-tools, topic-map, globe and front-page suites exercise history, search, compact cards and newspaper layout against synthetic headlines. The Linux phone reference accounts for whether the system has a Japanese font. Search uses Unicode letter, mark and number boundaries for spaced scripts and preserves literal queries in scripts commonly written without spaces. The history fix keeps the browser’s existing listener subscribed across collection-hour changes. Both fixes use the existing toolchain.

For the private replay, run `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>`. The reviewed edition lives under `.local/review/phase2-reader/translations-reviewed-openings-v2/reader-plane` in the primary checkout. English lines appear where a translation passed review. The adjacent audit records the exclusions. [Reader design](docs/design/p2.md) · [Layout decision](docs/adr/0032-reader-layout.md)
