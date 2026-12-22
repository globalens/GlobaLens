# Phase 2 · The GlobaLens reader

## Resume here · 21 December

On 21 December the owner asked the lead chat to take control of the project as its orchestrator. It plans, writes briefs and checks results; separate chats build, one track each. [The implementation plan](docs/3.0/implementation-plan.md) lists the tracks, the files each one owns and what each gate asks for. Claude has led since 19 December, with the authority Codex had: it pushes branches and opens pull requests, and merging stays with the owner. Codex's unfinished local work is saved outside the repository, in the owner's private fixtures folder (`codex-backup-2026-12-19`), with a README that explains how to restore it.

### Merge first

The live series starts on main at `d81b674`. Merge it in this order, using **Create a merge commit**, once `ci-ok` and CodeQL pass on each PR's current head. This repository keeps merged branches, so press **Delete branch** after each merge. GitHub then points the next pull request at main. Without that step, the next merge would land on the deleted PR's branch instead of on main. Marking a draft ready can trigger subscription-backed review.

1. [#96 · Lens readout kernel](https://github.com/globalens/GlobaLens/pull/96). Needs the owner's line-by-line review.
2. [#98 · Live instrument and timing overlay](https://github.com/globalens/GlobaLens/pull/98).
3. [#97 · Screen fit and geographic names](https://github.com/globalens/GlobaLens/pull/97).
4. [#99 · Honest place and language labels](https://github.com/globalens/GlobaLens/pull/99). Branches from #97, so merge it after #97.
5. [#100 · Implementation plan](https://github.com/globalens/GlobaLens/pull/100). Documentation only.

Wave 1's pull requests all start from #100 and are independent of each other, so they can merge in any order after it. When two of them refresh the same reference screenshots, the one that merges later regenerates them.

Main's lockfile still has Vite 8.3.6. A critical advisory published on 16 December (GHSA-p4f5-76q4-ffq7) affects that version, so OSV-Scanner fails any branch that has it. #96 moves the lockfile to Vite 8.3.8, and every later pull request in the series inherits the change. Until #96 merges, a new pull request cut from main fails that check.

Do not merge [#82](https://github.com/globalens/GlobaLens/pull/82) yet. It would tag `v3.0.0-p1` before Phase 1 has closed.

### Where things stand

- **Nothing is deployed.** Most of Phase 1's code is written, but no branch has the workflows or the pull deployer that would put it online. Writing them needs no account: that is tracks 1A and 1B.
- **The pull requests numbered 16 to 81 are superseded,** except [#30](https://github.com/globalens/GlobaLens/pull/30), whose monthly map rebuild waits for a decision. [#89](https://github.com/globalens/GlobaLens/pull/89) maps each one to the pull request that landed its work.
- **Wave 1 is under way:** the server path (1A), the site and storage path (1B), pipeline faults (1C), light and motion on the globe (1D), reading (1E), and research into English lines at scale (1F).

### Still open from the 10 December goal

- **Reading (track 1E):** `codex/reader-device-translation` (49f0896) translates uncovered headlines on the visitor's device. It conflicts with the honesty commit in five files; Codex stopped partway through merging the two, so start from #99 and bring the translation over it.
- **Access (track 2B):** Table view, freeze-frame, screen-reader summaries, and scoped shortcuts with a ? sheet. The sheet's setting turns shortcuts off through `data-shortcuts="off"`. A whole-page axe scan also finds a serious label-in-name mismatch on each headline's map button in `packages/ui/src/primitives/ListRow.tsx`: it shows "Map mention" but is named "Show on map". The existing scan misses it because an open dialog hides the list. Codex's uncommitted start is in the backup (`lens-access-*`).
- **Phone layout (track 1E):** on a phone, each headline row grows by a line when WebGL becomes ready and its map control appears. Reserve that space before WebGL is ready.
- **Fresh eyes:** rounds on a phone, a laptop and a wide screen are part of Gate 1.

The private before/after captures and timing runs are under `.local/review/phase2-reader/dec10` and the adjacent `instrument-` files.

## How to work here

The instrument distinguishes mapped reports, outlet identifiers, known languages, loaded story groups and reports located only to a surrounding region. Every count covers the newest reports, which phones and desktops share, so a shared link reads the same numbers on both. A desktop also draws older dots but does not count them, and Map key says so. Shift+P, or Map key's Lens timing button, measures the time from camera sample to numeric DOM update. Shift+P works on a fresh landing or with the map focused. A worker prepares outlet IDs for large windows once, so a turn can update the count without waiting behind map work. That one-time preparation is not timed. The instrument suite generates a synthetic window past the worker threshold, so it exercises both the worker and its deadline fallback. Run the Playwright instrument and readout suites and `mise run bench:lens-selection -- --readout --production --data <frozen-cdn>` to check the private edition.

A row's labels say only what its evidence supports. "Leading story" goes to a first row that is near the centre and whose title or reviewed English line names the city in geographic wording ("in Cairo", a dateline, a city council). A comma or a capital after the name proves nothing ("in Cairo, Egypt"); another country's state, province or nation after it marks a namesake ("Cairo, N.Y.", "Paris, Texas", "London, Ont."), so a story the mapper placed here by mistake cannot lead. A title that names only the country comes next. The rest are mapped mentions, which appear under one "Mapped mentions" label, and a first row more than 150 km from the centre is set like the rest of the list. When a title's letters strongly contradict its feed's language, the row shows the script ("Arabic script") and takes its direction, unless the language is also written in that script (Serbian in Latin). The feed language still drives filters and totals. The limits: only English wording counts as evidence, so a title in another language leads only through its reviewed English line; "in the United States" is not matched; and the namesake lists cover US, Canadian, Australian and UK-nation subdivisions only, so a story that says "Valencia, Venezuela" still counts for Valencia, Spain (`apps/web/src/lens/locality.ts`, `packages/ui/src/headline-language.ts`). `honesty.spec.ts` checks the labels on invented headlines.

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
