# Phase 2 · The GlobaLens reader

## Resume here · 21 December

On 21 December the owner asked the lead chat to take control of the project as its orchestrator. It plans, writes briefs and checks results; separate chats build, one track each. [The implementation plan](docs/3.0/implementation-plan.md) lists the tracks, the files each one owns and what each gate asks for. Claude has led since 19 December, with the authority Codex had: it pushes branches and opens pull requests, and merging stays with the owner. Codex's unfinished local work is saved outside the repository, in the owner's private fixtures folder (`codex-backup-2026-12-19`), with a README that explains how to restore it.

### Merges

**[#96](https://github.com/globalens/GlobaLens/pull/96), the Lens readout kernel, merged on 21 December.** The owner had the lead chat merge it after an independent review found the counts right. The review asks for one more test: nothing yet counts more than four outlets. That test is written, and goes in with the landing. Main now has Vite 8.3.8, so a branch cut from it passes OSV-Scanner again.

**Next: one landing pull request with everything else.** The join chat (track 1I) puts #98, #97, #99, #100 and every Wave 1 pull request on one branch. It started on 21 December, before the reviews were finished, so that clashes show up early. When the reviews have passed, it brings in the last fixes, runs the full checks on the result and finishes one pull request to main. Nobody has to merge the small ones; they are for review, and they are closed when the landing has merged. Don't merge #98 by itself: it still targets #96's branch, so it would not reach main.

Do not merge [#82](https://github.com/globalens/GlobaLens/pull/82) yet. It would tag `v3.0.0-p1` before Phase 1 has closed.

### Where things stand

- **Nothing is deployed.** The code that would put GlobaLens online is written and reviewed (tracks 1A and 1B), and its builders are fixing what the reviews found. None of it has run against a real account or server.
- **The old pull requests are closed.** On 21 December the owner agreed to close the 60 that newer work had replaced (#16 to #81, except [#30](https://github.com/globalens/GlobaLens/pull/30), whose monthly map rebuild waits for a decision). [#89](https://github.com/globalens/GlobaLens/pull/89) maps each one to the pull request that landed its work. Their branches still exist.
- **Wave 1 is under way:**

| Track | Pull requests | State on 21 December |
|---|---|---|
| 1A · Server path | [#101](https://github.com/globalens/GlobaLens/pull/101), [#105](https://github.com/globalens/GlobaLens/pull/105), [#112](https://github.com/globalens/GlobaLens/pull/112), [#118](https://github.com/globalens/GlobaLens/pull/118), [#121](https://github.com/globalens/GlobaLens/pull/121) | Rehearsed end to end in CI on x64 and arm64. Reviewed: land after fixes, which go into [#121](https://github.com/globalens/GlobaLens/pull/121) |
| 1B · Site and storage path | [#104](https://github.com/globalens/GlobaLens/pull/104), [#110](https://github.com/globalens/GlobaLens/pull/110), [#113](https://github.com/globalens/GlobaLens/pull/113), [#116](https://github.com/globalens/GlobaLens/pull/116), [#119](https://github.com/globalens/GlobaLens/pull/119) | Switched off until the owner sets up the accounts. Reviewed: land after fixes, which go into [#119](https://github.com/globalens/GlobaLens/pull/119) |
| 1C · Pipeline faults | [#103](https://github.com/globalens/GlobaLens/pull/103), [#109](https://github.com/globalens/GlobaLens/pull/109), [#120](https://github.com/globalens/GlobaLens/pull/120), [#122](https://github.com/globalens/GlobaLens/pull/122), [#111](https://github.com/globalens/GlobaLens/pull/111), [#115](https://github.com/globalens/GlobaLens/pull/115) | Built. In review, the ledger changes line by line |
| 1D · Light and motion | [#108](https://github.com/globalens/GlobaLens/pull/108), [#114](https://github.com/globalens/GlobaLens/pull/114), [#117](https://github.com/globalens/GlobaLens/pull/117) | Built. In review, while its builder fixes five faults: quiet places too dim, the globe's edge too bright, headlines that blank during replay, an unrounded ring label, and a ring drawn 7 px outside the circle it counts |
| 1E · Reading | [#102](https://github.com/globalens/GlobaLens/pull/102), [#106](https://github.com/globalens/GlobaLens/pull/106), [#107](https://github.com/globalens/GlobaLens/pull/107) | Built. In review |
| 1F · English at scale | [#123](https://github.com/globalens/GlobaLens/pull/123) | Reviewed and corrected. ADR-0045 ends with six questions for the owner |
| 1H · Hazard data check | [#124](https://github.com/globalens/GlobaLens/pull/124) | Report written |
| 1I · Landing | – | First join under way |

- **What the landing has to join.** Merging every pair of tracks showed overlaps in `.github/tests/test_workflows.py`, `docs/secrets.md`, `docs/runbooks/README.md`, `deploy/firstboot/firstboot.py`, `packages/ui/src/strings.ts` and five files under `apps/web/src/` (`globe/coverage.ts`, `lens/results.tsx`, `shell/shell.tsx`, `shell/state.ts`, `shell/top-bar.tsx`). Track 1A's rebuild also refuses a server that has already published, until track 1C's restore is connected to it. Track 1D draws the lights without deck.gl (ADR-0042). This page and the master plan (revision 12) already say so, while `main` keeps deck.gl until the landing.
- **A red browser check is not always your change.** Some browser tests fail at random on GitHub. The most frequent one, `screen-fit.spec.ts`, had a real cause: a close shared link waited for the public tile server before it showed the Lens. Track 1D fixed that in [#108](https://github.com/globalens/GlobaLens/pull/108). Three phone tests still fail now and then, also on branches that never touch the web app: `lens-headlines.spec.ts:96`, `peek-status.spec.ts:22` and `mobile-drawer.spec.ts:198`. Nobody has found the cause. They may be faults a reader would meet, such as a tap that opens nothing or a list that closes by itself, so don't call them noise. Track 1J looks for the cause on the joined branch, before the landing. Read the failing test before you run it again.
- **Kernel files still to review:** the ledger in #109, #115, #120 and #122. The working agreement asks for the owner's line-by-line review. For #96 the owner relied on an independent review instead; that choice covered #96 only, so ask again for these.

### Still open from the 10 December goal

- **Reading (track 1E):** `codex/reader-device-translation` (49f0896) translates uncovered headlines on the visitor's device. It conflicts with the honesty commit in five files; Codex stopped partway through merging the two, so start from #99 and bring the translation over it.
- **Access (track 2B):** Table view, freeze-frame, screen-reader summaries, and scoped shortcuts with a ? sheet. The sheet's setting turns shortcuts off through `data-shortcuts="off"`. A whole-page axe scan also finds a serious label-in-name mismatch on each headline's map button in `packages/ui/src/primitives/ListRow.tsx`: it shows "Map mention" but is named "Show on map". The existing scan misses it because an open dialog hides the list. Codex's uncommitted start is in the backup (`lens-access-*`).
- **Phone layout (track 1E):** on a phone, each headline row grows by a line when WebGL becomes ready and its map control appears. Reserve that space before WebGL is ready.
- **Fresh eyes:** rounds on a phone, a laptop and a wide screen are part of Gate 1.

The private before/after captures and timing runs are under `.local/review/phase2-reader/dec10` and the adjacent `instrument-` files.

## How to work here

The instrument distinguishes mapped reports, outlet identifiers, known languages, loaded story groups and reports located only to a surrounding region. Every count covers the newest reports, which phones and desktops share, so a shared link reads the same numbers on both. A desktop also draws older dots but does not count them, and Map key says so. Shift+P, or Map key's Lens timing button, measures the time from camera sample to numeric DOM update. Shift+P works on a fresh landing or with the map focused. A worker prepares outlet IDs for large windows once, so a turn can update the count without waiting behind map work. That one-time preparation is not timed. The instrument suite generates a synthetic window past the worker threshold, so it exercises both the worker and its deadline fallback. Run the Playwright instrument and readout suites and `mise run bench:lens-selection -- --readout --production --data <frozen-cdn>` to check the private edition.

A row's labels say only what its evidence supports. "Leading story" goes to a first row that is near the centre and whose title or reviewed English line names the city in geographic wording ("in Cairo", a dateline, a city council). A comma or a capital after the name proves nothing ("in Cairo, Egypt"); another country's state, province or nation after it marks a namesake ("Cairo, N.Y.", "Paris, Texas", "London, Ont."), so a story the mapper placed here by mistake cannot lead. A title that names only the country comes next. The rest are mapped mentions, which appear under one "Mapped mentions" label, and a first row more than 150 km from the centre is set like the rest of the list. When a title's letters strongly contradict its feed's language, the row shows the script ("Arabic script") and takes its direction, unless the language is also written in that script (Serbian in Latin). The feed language still drives filters and totals. The limits: only English wording counts as evidence, so a title in another language leads only through its reviewed English line; "in the United States" is not matched; and the namesake lists cover US, Canadian, Australian and UK-nation subdivisions only, so a story that says "Valencia, Venezuela" still counts for Valencia, Spain (`apps/web/src/lens/locality.ts`, `packages/ui/src/headline-language.ts`). `honesty.spec.ts` checks the labels on invented headlines.

The panoramic layout uses the reader’s existing CSS and MapLibre canvas. At wide aspect ratios the newspaper scrolls beside the globe. Both panes can use the full height. The centre and geographic aperture survive resizing. The lights are one custom MapLibre layer beneath the place labels, drawn with MapLibre's own projection (ADR-0042). The map uses custom controls, so the stock control stylesheet and sprites can be omitted.

The reader uses the cartography it already credits. When the rendered map has no place name, a static Natural Earth tile can identify an ocean, sea, island or country. The city catalogue and name tiles also work with the static globe. The browser needs no geocoding service or new library. The coordinate and browser checks are in `geographic-name.test.ts` and `geographic-name.spec.ts`.

## What needs the owner

- Decide how the ledger changes in #109, #115, #120 and #122 get reviewed before the landing: line by line, or by an independent chat as for #96.
- Answer the six questions at the end of ADR-0045 ([#123](https://github.com/globalens/GlobaLens/pull/123)) about English lines. They hold up track 2F, not the landing.
- For more reviewed English lines, use the existing pinned CPU models and private review worksheet on the next batch of eligible headlines that visitors actually see. Draft exact-title adequacy labels and ask the owner to spot-check names, numbers and meaning in languages they read. Keep failed or unreviewed pairs unpublished. This uses the existing Mac with no API fees or new service, plus review time. The private opening audit identifies which publishers need a fresh policy check before drafting.
- Choose the reference Android handset and C4 controls for physical measurements. Decide the pending source-row identity proposal. The public seven-day run and hosted rebuild still need hosting, escrow, custodians and protected CI.
- Decide whether one saved day may go up as a free public preview. Track 1B showed that it needs no card and no server. ADR-0037 in [#104](https://github.com/globalens/GlobaLens/pull/104) sets out what the owner would approve: third-party headlines shown the way a search engine shows them. It can go up after the landing. The owner also has to agree to the way out it offers outlets, a public opt-out form on GitHub.
- Look at the CodeQL alert on [#121](https://github.com/globalens/GlobaLens/pull/121). OVH defines its request signature with SHA-1, so the code cannot avoid it. If you agree, dismiss it as "won't fix".
- Renew the login of the automatic Claude review, or leave it off. GitHub's copy (`CLAUDE_CODE_OAUTH_TOKEN`) was refused on 21 December, so that check fails on every pull request marked ready. It is not a required check, and separate review chats do that work now.
- Spending, production changes and publication stay with the owner.

## How to verify

Run `mise run check` and `mise run web:check`. The Playwright reader-tools, topic-map, globe and front-page suites exercise history, search, compact cards and newspaper layout against synthetic headlines. The Linux phone reference accounts for whether the system has a Japanese font. Search uses Unicode letter, mark and number boundaries for spaced scripts and preserves literal queries in scripts commonly written without spaces. The history fix keeps the browser’s existing listener subscribed across collection-hour changes. Both fixes use the existing toolchain.

For the private replay, run `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>`. The reviewed edition lives under `.local/review/phase2-reader/translations-reviewed-openings-v2/reader-plane` in the primary checkout. English lines appear where a translation passed review. The adjacent audit records the exclusions. [Reader design](docs/design/p2.md) · [Layout decision](docs/adr/0032-reader-layout.md)
