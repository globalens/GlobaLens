# Phase 2 · The GlobaLens reader

## Resume here · 23 December

On 21 December the owner asked the lead chat to take control of the project as its orchestrator. It plans, writes briefs and checks results; separate chats build, one track each. [The implementation plan](docs/3.0/implementation-plan.md) lists the tracks, the files each one owns and what each gate asks for. Claude has led since 19 December, with the authority Codex had: it pushes branches and opens pull requests, and merging stays with the owner. Codex's unfinished local work is saved outside the repository, in the owner's private fixtures folder (`codex-backup-2026-12-19`), with a README that explains how to restore it.

### Merges

**[#96](https://github.com/globalens/GlobaLens/pull/96), the Lens readout kernel, merged on 21 December, and [#125](https://github.com/globalens/GlobaLens/pull/125), the Wave 1 landing, on 22 December** (`688f93b`). The owner had the lead chat merge both and accepted the independent reviews of the kernel and ledger code in place of a line-by-line read. #125 holds #97 to #124, which are closed. Nothing went online with it.

The merge ran `images.yml` for the first time. It built the server's four programs on both architectures and opened [#133](https://github.com/globalens/GlobaLens/pull/133) with the first release. **Leave #133 open until the owner wants a server.**

**The second landing, [#136](https://github.com/globalens/GlobaLens/pull/136), merged on 22 December** (`a83f0e9`). It joined the look ([#130](https://github.com/globalens/GlobaLens/pull/130), with [#127](https://github.com/globalens/GlobaLens/pull/127) inside), the order of the headline list ([#132](https://github.com/globalens/GlobaLens/pull/132)), the last safeguards before a server ([#128](https://github.com/globalens/GlobaLens/pull/128)), the place search ([#129](https://github.com/globalens/GlobaLens/pull/129)), a phone's map files ([#131](https://github.com/globalens/GlobaLens/pull/131)) and GitHub's tests in four parts ([#135](https://github.com/globalens/GlobaLens/pull/135)).

**This page came with [#126](https://github.com/globalens/GlobaLens/pull/126), the free preview's saved day.** If you read it on `main`, the owner has approved showing the headlines of 10 November 2026 and the public form for outlets that want to be left out.

It also holds [#139](https://github.com/globalens/GlobaLens/pull/139): on a saved day every time on the page is UTC, while the live site keeps the reader's own clock. With it came [#137](https://github.com/globalens/GlobaLens/pull/137), where "Show more headlines" only adds rows below the ones already shown and Back returns to the same list, and [#138](https://github.com/globalens/GlobaLens/pull/138), which steadies browser tests.

**The third landing, [#145](https://github.com/globalens/GlobaLens/pull/145), joins what was built while the preview waited:** a checked model of the lease ([#140](https://github.com/globalens/GlobaLens/pull/140)), tests that kill the real pipeline on purpose ([#141](https://github.com/globalens/GlobaLens/pull/141)), a search over the whole day that also finds states and provinces ([#142](https://github.com/globalens/GlobaLens/pull/142)), a city that keeps its name beside a pin ([#143](https://github.com/globalens/GlobaLens/pull/143)), and a rule that keeps a headline off a town or a country when nothing speaks for it ([#144](https://github.com/globalens/GlobaLens/pull/144)). **The saved day has to be packed again before this landing goes online,** because #142 and #144 change what the pack holds. That means a new release in `globalens/editions` and its fingerprint in `edition.json`. The preview refuses to build with the old pack.

**Next, in this order:**

1. **The free preview,** at `globalens-preview.newsglobe.workers.dev`. The newest run of the `free-preview` workflow says whether it is up. The owner has made the accounts, the private repository `globalens/editions` and the two keys, which end on 22 March 2027. `docs/runbooks/free-preview.md` says how to change the preview and how to take it down.
2. **The third landing and the preview's first update:** finish the reviews, pack the day once, then ask the owner once for both.
3. **The server,** by the steps in `docs/runbooks/README.md`, once the owner wants one.
4. **The rest of Wave 1:** the frame rate, measured while the Mac is quiet. Then Gate 1.

Do not merge [#82](https://github.com/globalens/GlobaLens/pull/82) yet. It would tag `v3.0.0-p1` before Phase 1 has closed.

### Where things stand

- **Nothing but the free preview goes online yet.** It needs no server. The code for the live site is written, reviewed and rehearsed in CI, and none of it has run against a real server or real storage.
- **`main` changes only through a pull request with a green `ci-ok`, which the owner merges** (`docs/runbooks/README.md`, step 1). A pull request that a workflow opened starts no checks by itself: press "Approve workflows to run" on it.
- **The old pull requests are closed.** On 21 December the owner agreed to close the 60 that newer work had replaced (#16 to #81, except [#30](https://github.com/globalens/GlobaLens/pull/30), whose monthly map rebuild waits for a decision). [#89](https://github.com/globalens/GlobaLens/pull/89) maps each one to the pull request that landed its work. Their branches still exist.
- **Wave 1:**

| Track | Pull requests | State on 23 December |
|---|---|---|
| 1A · Server path | [#101](https://github.com/globalens/GlobaLens/pull/101), [#105](https://github.com/globalens/GlobaLens/pull/105), [#112](https://github.com/globalens/GlobaLens/pull/112), [#118](https://github.com/globalens/GlobaLens/pull/118), [#121](https://github.com/globalens/GlobaLens/pull/121) | Merged. Rehearsed end to end in CI on x64 and arm64 |
| 1B · Site and storage path | [#104](https://github.com/globalens/GlobaLens/pull/104), [#110](https://github.com/globalens/GlobaLens/pull/110), [#113](https://github.com/globalens/GlobaLens/pull/113), [#116](https://github.com/globalens/GlobaLens/pull/116), [#119](https://github.com/globalens/GlobaLens/pull/119) | Merged. The free preview is set up ([#126](https://github.com/globalens/GlobaLens/pull/126)); storage and the live site stay switched off |
| 1C · Pipeline faults | [#103](https://github.com/globalens/GlobaLens/pull/103), [#109](https://github.com/globalens/GlobaLens/pull/109), [#120](https://github.com/globalens/GlobaLens/pull/120), [#122](https://github.com/globalens/GlobaLens/pull/122), [#111](https://github.com/globalens/GlobaLens/pull/111), [#115](https://github.com/globalens/GlobaLens/pull/115) | Merged. The ledger was reviewed line by line, twice, and found sound |
| 1D · Light and motion | [#108](https://github.com/globalens/GlobaLens/pull/108), [#114](https://github.com/globalens/GlobaLens/pull/114), [#117](https://github.com/globalens/GlobaLens/pull/117) | Merged |
| 1E · Reading | [#102](https://github.com/globalens/GlobaLens/pull/102), [#106](https://github.com/globalens/GlobaLens/pull/106), [#107](https://github.com/globalens/GlobaLens/pull/107) | Merged |
| 1F · English at scale | [#123](https://github.com/globalens/GlobaLens/pull/123) | Merged. ADR-0045 ends with six questions for the owner |
| 1H · Hazard data check | [#124](https://github.com/globalens/GlobaLens/pull/124) | Merged. 19 of 27 listed crises can be measured *(research)*, if two more sources join (ADR-0046, proposed). Three letters about reuse are drafted for the owner to send |
| 1I · Landing | [#125](https://github.com/globalens/GlobaLens/pull/125), [#136](https://github.com/globalens/GlobaLens/pull/136) | Both merged on 22 December |
| 1K · The look | [#130](https://github.com/globalens/GlobaLens/pull/130) | In the second landing, reviewed twice. Every page has one calm look and plain words. A headline's pin stands on its light with the place's name under it, at every zoom |
| 1L · One story, one row | [#127](https://github.com/globalens/GlobaLens/pull/127), [#132](https://github.com/globalens/GlobaLens/pull/132) | In the second landing, reviewed twice. One big story could fill a place's first screen in eight wordings. Now at most two of every eight rows tell the same event, as far as their words show it. A country's own list opens with headlines |
| 1M · Before the first server | [#128](https://github.com/globalens/GlobaLens/pull/128) | In the second landing, reviewed. A rebuild can no longer erase a server that still publishes, and the guide says when a run that ended red needs no second one |
| Right places | [#129](https://github.com/globalens/GlobaLens/pull/129) | In the second landing, reviewed. The search knows 7,375 places instead of 1,251 *(research)*, from Natural Earth's larger city list (public domain; the owner approved the download on 22 December). It stays silent instead of suggesting a wrong place, and the page takes the name of the place someone picks |
| A phone's map files | [#131](https://github.com/globalens/GlobaLens/pull/131) | In the second landing, reviewed. A phone starts its decoding worker only when there is a file to decode, which also ends a random red test |
| 1J · Faster answers | [#135](https://github.com/globalens/GlobaLens/pull/135) | In the second landing. The browser suite runs in four parts with the same tests, so a pull request has its answer in about 12 minutes instead of about 25 *(research)*. `ci-ok` now also fails when a part is skipped |
| 1G · Proof of the pipeline | [#140](https://github.com/globalens/GlobaLens/pull/140), [#141](https://github.com/globalens/GlobaLens/pull/141) | In the third landing. The model is reviewed: no blocker, and its fixes are being built. The harness's review is under way. TLC checks a model of the ledger's lease (ADR-0047), and eight broken versions of it fail as they should. The chaos harness kills and freezes the real programs: briefly on pull requests that touch the pipeline, and over a day of files every night. Its first full run found no fault |
| The search | [#142](https://github.com/globalens/GlobaLens/pull/142), [#143](https://github.com/globalens/GlobaLens/pull/143) | In the third landing, reviewed twice. The last fixes are being built; two of them, for Korean and Turkish words, change the search files. One search looks at every headline of the day and shows the ring's own first. States, provinces and a few wider areas are places. Enter finds the right place for 741 of 884 tries, 445 before *(research)* |
| The right spot | [#144](https://github.com/globalens/GlobaLens/pull/144) | In the third landing, reviewed. A headline stands at a town, a state or a country only when something in GDELT's record speaks for that place (ADR-0048). On a day the rule had not seen, 79 of 100 are in the right state, 72 before. A second reader who did not know the first answers gets 78 and 72 *(research)*. The master plan asks for 85. The price: on 10 November 19,981 of 268,429 headlines have no place any more, so the page does not show them *(research)* |

- **Random browser failures.** Five browser tests went red at random until 22 December, each for a fault that a reader could meet. The second landing holds the last of the fixes. An older branch can still go red, so read the failing test before you run it again. Four more tests raced a slow machine and now wait for the page instead ([#138](https://github.com/globalens/GlobaLens/pull/138), [#139](https://github.com/globalens/GlobaLens/pull/139)). A merge needs a green `ci-ok`, so a random failure holds it up. Steady the test instead of running it again.
- **Kernel files:** an independent chat read every changed line of the ledger in #109, #115, #120 and #122, then the fixes, and found it sound. It took four rules out one by one, and a test caught each. On 22 December the owner accepted this in place of their own line-by-line review. Ask again for the next change to a kernel.
- **Small tasks, next:**
  - Headlines that name their town early first: measured on 23 December, not built. The order that was picked gained 10 points on 15 places and nothing on 15 others. Today 58 of 100 first-ten headlines are news from the place, and 32 only mention it *(research)*.
  - A headline without a place is on no list, not even in the worldwide search. A title row without a place could bring it back there. That changes the title shards and the search files.
  - GDELT reads single Chinese characters as countries, so the rule ignores 12 countries in Chinese reports. About 45 headlines a day in Chinese or Japanese that are really about such a country lose a witness *(research)*.
  - The page counts at most 100,000 reports. It takes the newest hours first and then any older hour that still fits, so on 10 November five hours in the middle of the day go uncounted.
  - The outlet table and the list of misread town names come from one week, 9 to 15 November. When they are a month old, make them again (`python -m gdelt.make_place_tables`) and read the list.
  - Before a standby server is promoted (Phase 2), the ledger's epoch must be in the commits of `fence.py`, `aside.py` and `publish.py`, and in the comparison of `now.json`. The start-up guard does not stop a process that already runs.
  - A publisher that hangs without dying holds up publishing until someone stops it.
  - **Before a server runs:** a file on which the worker fails in a way nobody foresaw is tried again every five minutes for ever. Its row stays `verified` without an error, and no alarm names it (reproduced in the model's review). Set it aside after a number of tries; `attempts` already counts them. This changes the ledger, a kernel, so it needs its property tests, the walkthrough and the owner's review.
  - The chaos harness does not cover enrichment jobs and tier 2 yet, and its nightly traces are not kept in storage.
  - One big story still takes several rows. In the preview's trial run, London's first eight rows told six stories *(research)*.
  - The page's first layout is slow on a slow phone.
  - Two builds of one commit can differ in `404.html`, so `mise run web:repro` fails now and then.
  - 33 province names in the city list are damaged. No reader sees one today.

### Still open from the 10 December goal

- **Access (track 2B):** Table view, freeze-frame, screen-reader summaries, and scoped shortcuts with a ? sheet. The sheet's setting turns shortcuts off through `data-shortcuts="off"`. Codex's uncommitted start is in the backup (`lens-access-*`).
- **Fresh eyes:** rounds on a phone, a laptop and a wide screen are part of Gate 1. The first round, on 22 December, gave 30 findings. The globe, the lights and the type hold up; the screen was crowded, above all on a phone. Tracks 1K and 1L took them on. The next round follows the second landing.

The private before/after captures and timing runs are under `.local/review/phase2-reader/dec10` and the adjacent `instrument-` files.

## How to work here

The instrument distinguishes mapped reports, outlet identifiers, known languages, loaded story groups and reports located only to a surrounding region. Every count covers the newest reports, which phones and desktops share, so a shared link reads the same numbers on both. A desktop also draws older dots but does not count them, and "About this map" (the i button) says so. Shift+P, or "How fast the numbers follow the globe" on that sheet, measures the time from camera sample to numeric DOM update. Shift+P works on a fresh landing or with the map focused. A worker prepares outlet IDs for large windows once, so a turn can update the count without waiting behind map work. That one-time preparation is not timed. The instrument suite generates a synthetic window past the worker threshold, so it exercises both the worker and its deadline fallback. Run the Playwright instrument and readout suites and `mise run bench:lens-selection -- --readout --production --data <frozen-cdn>` to check the private edition.

A row's labels say only what its evidence supports. The first row needs no label when it is near the centre and its title or reviewed English line names the city in geographic wording ("in Cairo", a dateline, a city council) or the country, in a language the visitor reads. A comma or a capital after the name proves nothing ("in Cairo, Egypt"); another country's state, province or nation after it marks a namesake ("Cairo, N.Y.", "Paris, Texas", "London, Ont."), so a story the mapper placed here by mistake cannot lead. A country's name only helps to choose the first row and breaks ties. The rest appear under one label, "Stories that mention this area", and at most two of every eight rows tell the same event, as far as their words show it. When a title's letters strongly contradict its feed's language, the row shows the script ("Arabic script", or "Language not confirmed" for Latin letters) and takes its direction, unless the language is also written in that script (Serbian in Latin). The feed language still drives filters and totals. The limits: only English wording counts as evidence, so a title in another language leads only through its reviewed English line; only five countries are also known by their everyday names ("in Britain"); and the namesake lists cover US, Canadian, Australian and UK-nation subdivisions only, so a story that says "Valencia, Venezuela" still counts for Valencia, Spain (`apps/web/src/lens/locality.ts`, `packages/ui/src/headline-language.ts`). `honesty.spec.ts` checks the labels on invented headlines.

Times follow the reader's own clock, day first. On a saved day every time is UTC, as on Stats and Cost.

The panoramic layout uses the reader’s existing CSS and MapLibre canvas. At wide aspect ratios the newspaper scrolls beside the globe. Both panes can use the full height. The centre and geographic aperture survive resizing. The lights are one custom MapLibre layer beneath the place labels, drawn with MapLibre's own projection (ADR-0042). The map uses custom controls, so the stock control stylesheet and sprites can be omitted.

The reader uses the cartography it already credits. When the rendered map has no place name, a static Natural Earth tile can identify an ocean, sea, island or country. The city catalogue and name tiles also work with the static globe. The search has a second list, 5,762 towns, which loads when it opens. Towns never name an area, except the one a reader has just picked (ADR-0044). The browser needs no geocoding service or new library. The coordinate and browser checks are in `geographic-name.test.ts` and `geographic-name.spec.ts`.

## What needs the owner

- Answer the six questions at the end of ADR-0045 ([#123](https://github.com/globalens/GlobaLens/pull/123)) about English lines. They hold up track 2F, not the next landing.
- Decide §17 question 30 of the master plan before Wave 4: Press E shows one harm at a time, and two more sources join. Track 1H has drafted three letters, to IPC, GDACS and UNHCR. Send them once the free preview is up, so that the agencies have something to look at.
- For more reviewed English lines, use the existing pinned CPU models and private review worksheet on the next batch of eligible headlines that visitors actually see. Draft exact-title adequacy labels and ask the owner to spot-check names, numbers and meaning in languages they read. Keep failed or unreviewed pairs unpublished. This uses the existing Mac with no API fees or new service, plus review time. The private opening audit identifies which publishers need a fresh policy check before drafting.
- Choose the reference Android handset and C4 controls for physical measurements. Decide the pending source-row identity proposal. The public seven-day run and hosted rebuild still need hosting, escrow, custodians and protected CI.
- Open the free preview on a real phone and in Safari before you share its address. Nobody has tried either.
- Look at the CodeQL alert that came to `main` with [#125](https://github.com/globalens/GlobaLens/pull/125). OVH defines its request signature with SHA-1, so the code cannot avoid it. If you agree, dismiss it as "won't fix".
- Renew the login of the automatic Claude review, or leave it off. GitHub's copy (`CLAUDE_CODE_OAUTH_TOKEN`) was refused on 21 December, so that check fails on every pull request marked ready. It is not a required check, and separate review chats do that work now.
- Approve track 1B's update to the agents' hook, `.claude/hooks/deny_prod.py`. It covers the new deploy workflows, and all of its tests pass. Agents don't change their own guard rails, so the lead has the patch ready and has not applied it.
- Spending, production changes and publication stay with the owner.

## How to verify

Run `mise run check` and `mise run web:check`. The Playwright reader-tools, topic-map, globe and front-page suites exercise history, search, compact cards and newspaper layout against synthetic headlines. The Linux phone reference accounts for whether the system has a Japanese font. Search uses Unicode letter, mark and number boundaries for spaced scripts and preserves literal queries in scripts commonly written without spaces. The history fix keeps the browser’s existing listener subscribed across collection-hour changes. Both fixes use the existing toolchain.

For the private replay, run `mise run reader:preview -- <frozen-cdn> <pinned-map-directory>`. The reviewed edition lives under `.local/review/phase2-reader/translations-reviewed-openings-v2/reader-plane` in the primary checkout. English lines appear where a translation passed review. The adjacent audit records the exclusions. [Reader design](docs/design/p2.md) · [Layout decision](docs/adr/0032-reader-layout.md)
