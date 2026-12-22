# Phase 2 · The GlobaLens reader

## Resume here · 22 December

On 21 December the owner asked the lead chat to take control of the project as its orchestrator. It plans, writes briefs and checks results; separate chats build, one track each. [The implementation plan](docs/3.0/implementation-plan.md) lists the tracks, the files each one owns and what each gate asks for. Claude has led since 19 December, with the authority Codex had: it pushes branches and opens pull requests, and merging stays with the owner. Codex's unfinished local work is saved outside the repository, in the owner's private fixtures folder (`codex-backup-2026-12-19`), with a README that explains how to restore it.

### Merges

**[#96](https://github.com/globalens/GlobaLens/pull/96), the Lens readout kernel, merged on 21 December.** The owner had the lead chat merge it after an independent review found the counts right.

**[#125](https://github.com/globalens/GlobaLens/pull/125) is the Wave 1 landing. If you read this on `main`, it has merged.** It holds #97 to #124. Those were for review, and can be closed once it is in. Nothing goes online with it. One thing starts by itself: `images.yml` builds the server's four programs and proposes the first release as a pull request. Leave that one open until the owner wants a server.

**After it, in this order:**

1. **A second landing** with the tracks that started from the first one: 1K (the look), 1L (one story, one row) and 1M (before the first server).
2. **[#126](https://github.com/globalens/GlobaLens/pull/126), the free preview,** once the owner has done its steps and approves showing that day's headlines.
3. **The server,** by the steps in `docs/runbooks/README.md`, which the landing brings.

Do not merge [#82](https://github.com/globalens/GlobaLens/pull/82) yet. It would tag `v3.0.0-p1` before Phase 1 has closed.

### Where things stand

- **Nothing is deployed.** The code that would put GlobaLens online is written, reviewed and rehearsed in CI. None of it has run against a real account or server.
- **The old pull requests are closed.** On 21 December the owner agreed to close the 60 that newer work had replaced (#16 to #81, except [#30](https://github.com/globalens/GlobaLens/pull/30), whose monthly map rebuild waits for a decision). [#89](https://github.com/globalens/GlobaLens/pull/89) maps each one to the pull request that landed its work. Their branches still exist.
- **Wave 1:**

| Track | Pull requests | State on 22 December |
|---|---|---|
| 1A · Server path | [#101](https://github.com/globalens/GlobaLens/pull/101), [#105](https://github.com/globalens/GlobaLens/pull/105), [#112](https://github.com/globalens/GlobaLens/pull/112), [#118](https://github.com/globalens/GlobaLens/pull/118), [#121](https://github.com/globalens/GlobaLens/pull/121) | Ready to land. Rehearsed end to end in CI on x64 and arm64. All 17 review findings are fixed, and a test fails when any of the tested fixes is taken out |
| 1B · Site and storage path | [#104](https://github.com/globalens/GlobaLens/pull/104), [#110](https://github.com/globalens/GlobaLens/pull/110), [#113](https://github.com/globalens/GlobaLens/pull/113), [#116](https://github.com/globalens/GlobaLens/pull/116), [#119](https://github.com/globalens/GlobaLens/pull/119) | Ready to land, and switched off until the owner sets up the accounts. All 17 findings are answered. [#126](https://github.com/globalens/GlobaLens/pull/126) puts the saved day online, so it stays out of the landing |
| 1C · Pipeline faults | [#103](https://github.com/globalens/GlobaLens/pull/103), [#109](https://github.com/globalens/GlobaLens/pull/109), [#120](https://github.com/globalens/GlobaLens/pull/120), [#122](https://github.com/globalens/GlobaLens/pull/122), [#111](https://github.com/globalens/GlobaLens/pull/111), [#115](https://github.com/globalens/GlobaLens/pull/115) | Ready to land. Reviewed line by line, twice: the ledger is sound |
| 1D · Light and motion | [#108](https://github.com/globalens/GlobaLens/pull/108), [#114](https://github.com/globalens/GlobaLens/pull/114), [#117](https://github.com/globalens/GlobaLens/pull/117) | Ready to land after a second review. The last red test had a real cause: after a lost graphics context, the globe waited for the whole flight before it came back |
| 1E · Reading | [#102](https://github.com/globalens/GlobaLens/pull/102), [#106](https://github.com/globalens/GlobaLens/pull/106), [#107](https://github.com/globalens/GlobaLens/pull/107) | Ready to land after a second review. Some large cities are missing from the search (Cologne, Giza, Haifa), and a wrong place can be suggested for them. A small pull request takes that on |
| 1F · English at scale | [#123](https://github.com/globalens/GlobaLens/pull/123) | Reviewed and corrected. ADR-0045 ends with six questions for the owner |
| 1H · Hazard data check | [#124](https://github.com/globalens/GlobaLens/pull/124) | Done. 19 of 27 listed crises can be measured *(research)*, if two more sources join (ADR-0046, proposed). Three letters about reuse are drafted for the owner to send |
| 1I · Landing | [#125](https://github.com/globalens/GlobaLens/pull/125) | Every track is joined. A separate review of the joining found no blocker. Three small points go in before the merge: a planned stop during a long restore, the daily limit on a shared link, and how long the server's keys live |
| 1K · The look | none yet | The first pictures are approved: a phone map without boxes, globe and list side by side on laptops, one line of numbers. The other pages, the tests and the pull request follow |
| 1L · One story, one row | [#127](https://github.com/globalens/GlobaLens/pull/127) | Near-identical headlines become one row, and the leading story is one the visitor can read. The chat that built it judged 320 merges and found none wrong *(research)*. Another chat now reviews it on a day it was not tuned on |
| 1M · Before the first server | none yet | Four points from the review of the landing that matter once a server exists: replacing it, a late approval, a backup key that doesn't fit, and a release check that never answers |

- **Random browser failures.** Five browser tests went red at random until 22 December, each for a fault that a reader could meet. The landing holds the fixes. An older branch can still go red, so read the failing test before you run it again.
- **Kernel files:** an independent chat read every changed line of the ledger in #109, #115, #120 and #122, then the fixes, and found it sound. It took four rules out one by one, and a test caught each. The working agreement asks for the owner's line-by-line review, so ask whether this review is enough, as it was for #96.

### Still open from the 10 December goal

- **Access (track 2B):** Table view, freeze-frame, screen-reader summaries, and scoped shortcuts with a ? sheet. The sheet's setting turns shortcuts off through `data-shortcuts="off"`. A whole-page axe scan also finds a serious label-in-name mismatch on each headline's map button in `packages/ui/src/primitives/ListRow.tsx`: it shows "Map mention" but is named "Show on map". The existing scan misses it because an open dialog hides the list. Codex's uncommitted start is in the backup (`lens-access-*`).
- **Fresh eyes:** rounds on a phone, a laptop and a wide screen are part of Gate 1. The first round, on 22 December, gave 30 findings. The globe, the lights and the type hold up; the screen is crowded, above all on a phone. Tracks 1K and 1L take them on.

The private before/after captures and timing runs are under `.local/review/phase2-reader/dec10` and the adjacent `instrument-` files.

## How to work here

The instrument distinguishes mapped reports, outlet identifiers, known languages, loaded story groups and reports located only to a surrounding region. Every count covers the newest reports, which phones and desktops share, so a shared link reads the same numbers on both. A desktop also draws older dots but does not count them, and Map key says so. Shift+P, or Map key's Lens timing button, measures the time from camera sample to numeric DOM update. Shift+P works on a fresh landing or with the map focused. A worker prepares outlet IDs for large windows once, so a turn can update the count without waiting behind map work. That one-time preparation is not timed. The instrument suite generates a synthetic window past the worker threshold, so it exercises both the worker and its deadline fallback. Run the Playwright instrument and readout suites and `mise run bench:lens-selection -- --readout --production --data <frozen-cdn>` to check the private edition.

A row's labels say only what its evidence supports. "Leading story" goes to a first row that is near the centre and whose title or reviewed English line names the city in geographic wording ("in Cairo", a dateline, a city council). A comma or a capital after the name proves nothing ("in Cairo, Egypt"); another country's state, province or nation after it marks a namesake ("Cairo, N.Y.", "Paris, Texas", "London, Ont."), so a story the mapper placed here by mistake cannot lead. A title that names only the country comes next. The rest are mapped mentions, which appear under one "Mapped mentions" label, and a first row more than 150 km from the centre is set like the rest of the list. When a title's letters strongly contradict its feed's language, the row shows the script ("Arabic script") and takes its direction, unless the language is also written in that script (Serbian in Latin). The feed language still drives filters and totals. The limits: only English wording counts as evidence, so a title in another language leads only through its reviewed English line; "in the United States" is not matched; and the namesake lists cover US, Canadian, Australian and UK-nation subdivisions only, so a story that says "Valencia, Venezuela" still counts for Valencia, Spain (`apps/web/src/lens/locality.ts`, `packages/ui/src/headline-language.ts`). `honesty.spec.ts` checks the labels on invented headlines.

The panoramic layout uses the reader’s existing CSS and MapLibre canvas. At wide aspect ratios the newspaper scrolls beside the globe. Both panes can use the full height. The centre and geographic aperture survive resizing. The lights are one custom MapLibre layer beneath the place labels, drawn with MapLibre's own projection (ADR-0042). The map uses custom controls, so the stock control stylesheet and sprites can be omitted.

The reader uses the cartography it already credits. When the rendered map has no place name, a static Natural Earth tile can identify an ocean, sea, island or country. The city catalogue and name tiles also work with the static globe. The browser needs no geocoding service or new library. The coordinate and browser checks are in `geographic-name.test.ts` and `geographic-name.spec.ts`.

## What needs the owner

- Decide whether the independent review of the ledger changes in #109, #115, #120 and #122 is enough, as it was for #96. Ask this together with the landing.
- Answer the six questions at the end of ADR-0045 ([#123](https://github.com/globalens/GlobaLens/pull/123)) about English lines. They hold up track 2F, not the landing.
- Decide §17 question 30 of the master plan before Wave 4: Press E shows one harm at a time, and two more sources join. Track 1H has drafted three letters, to IPC, GDACS and UNHCR. Send them once the free preview is up, so that the agencies have something to look at.
- For more reviewed English lines, use the existing pinned CPU models and private review worksheet on the next batch of eligible headlines that visitors actually see. Draft exact-title adequacy labels and ask the owner to spot-check names, numbers and meaning in languages they read. Keep failed or unreviewed pairs unpublished. This uses the existing Mac with no API fees or new service, plus review time. The private opening audit identifies which publishers need a fresh policy check before drafting.
- Choose the reference Android handset and C4 controls for physical measurements. Decide the pending source-row identity proposal. The public seven-day run and hosted rebuild still need hosting, escrow, custodians and protected CI.
- Decide whether one saved day may go up as a free public preview. Track 1B showed that it needs no card and no server. ADR-0037 in [#104](https://github.com/globalens/GlobaLens/pull/104) sets out what the owner would approve: third-party headlines shown the way a search engine shows them. It can go up after the landing. The owner also has to agree to the way out it offers outlets, a public opt-out form on GitHub.
- Look at the CodeQL alert on [#125](https://github.com/globalens/GlobaLens/pull/125). OVH defines its request signature with SHA-1, so the code cannot avoid it. If you agree, dismiss it as "won't fix".
- Renew the login of the automatic Claude review, or leave it off. GitHub's copy (`CLAUDE_CODE_OAUTH_TOKEN`) was refused on 21 December, so that check fails on every pull request marked ready. It is not a required check, and separate review chats do that work now.
- Approve track 1B's update to the agents' hook, `.claude/hooks/deny_prod.py`. It covers the new deploy workflows, and all of its tests pass. Agents don't change their own guard rails, so the lead has the patch ready and has not applied it.
- Spending, production changes and publication stay with the owner.

## How to verify

Run `mise run check` and `mise run web:check`. The Playwright reader-tools, topic-map, globe and front-page suites exercise history, search, compact cards and newspaper layout against synthetic headlines. The Linux phone reference accounts for whether the system has a Japanese font. Search uses Unicode letter, mark and number boundaries for spaced scripts and preserves literal queries in scripts commonly written without spaces. The history fix keeps the browser’s existing listener subscribed across collection-hour changes. Both fixes use the existing toolchain.

For the private replay, run `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>`. The reviewed edition lives under `.local/review/phase2-reader/translations-reviewed-openings-v2/reader-plane` in the primary checkout. English lines appear where a translation passed review. The adjacent audit records the exclusions. [Reader design](docs/design/p2.md) · [Layout decision](docs/adr/0032-reader-layout.md)
