# ADR-0037 · Show one saved day on a free Cloudflare address before anything is paid for

Status: proposed · 2026-12-21 · Phase 1, tasks 12 and 18

## Context

The reader works on the owner's machine and nowhere else. The planned address needs object storage, which asks for a payment method, and a server, which costs money each month (master plan §14). The question is whether people can see GlobaLens before either exists, with no card and no server. The page would show one saved day, so it must name the day and never look live.

Three facts about the reader decide what can host it.

- It is a static export: pages, scripts, fonts and data files. Nothing renders on a request.
- It reads the two map files and the headline files by byte range, and refuses an answer that is not a `206` with the exact range (`packages/lens/src/title-shard.ts`).
- One saved day is about 4,000 files. The map is one 45 MB file and the place outlines one 7.6 MB file (`packages/basemap/pins.json`).

## Prior

Expected before looking: Cloudflare's static hosting would fail on the 25 MiB file limit alone, and splitting the map by zoom would fix it. That was wrong. The file limit is real, and so are two problems that splitting by zoom leaves in place. Static hosting ignores a byte range and answers `200` with the whole file. It also redirects a path with a bare `=` to its encoded form, and every live file sits under `dt=<day>`, while the reader refuses redirects. The second only showed up when the preview ran in Cloudflare's local runtime.

## What the providers allow today

Read on 2026-12-21 from each provider's own pages.

| | Cloudflare Workers, static files | Cloudflare R2 | GitHub Pages |
|---|---|---|---|
| Cost | Free, static requests unlimited ([billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)) | 10 GB free, but a subscription checkout first ([pricing](https://developers.cloudflare.com/r2/pricing/)) | Free for a public repository |
| Card | The owner's account was made without one | Asked for one on this account | No |
| Files | 20,000 a version, 25 MiB each ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | No limit that matters here | 1 GB a site ([limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)) |
| Byte ranges | Ignored; a small Worker can answer them | Yes | Yes (a request on 2026-12-21 got a `206`) |
| Traffic | Worker requests: 100,000 a day, 10 ms of processor time each | 10 million reads a month; `r2.dev` is rate limited and not for production | 100 GB a month, a soft limit |
| Our headers | Yes (`_headers`) | Not for pages | No |

## Options considered

1. **Cloudflare Workers static files with a small range Worker.** The map is stored in 512 KiB parts. A Worker of about 100 lines answers the maps and the day's live files, with a `206` where a range is asked for. Pages, scripts, fonts and search are plain static files that never reach it. It uses the same host, the same headers and the same tool as the planned site, so it also rehearses the real deploy. Costs: one API token kept in GitHub, and a daily limit on map and live reads. Past the limit Cloudflare answers `429`; the map then falls back to OpenFreeMap, and the page says the news is back after midnight UTC.
2. **Cloudflare static files with no Worker, and OpenFreeMap at every zoom.** No limit to run into. But the place outlines have no other source, so the shaded regions go, and headline files need ranges as well, so headlines would fail until the reader is changed to fetch whole files. Splitting the map by zoom falls here too: each piece still needs ranges.
3. **GitHub Pages.** No new account and no stored key. Ranges work. But it sets none of our response headers, so the rule against framing the page and the type-guessing rule are lost, and a project address has a `/GlobaLens/` prefix the site cannot run under. A second repository named after the organization would fix the prefix and needs a key to write to it.
4. **R2 for the data, as planned.** The right home later. It asks for a payment method now, which is what this decision avoids.

## Decision

Option 1. A separate Worker named `globalens-preview`, so the preview can come and go without touching the site's own address.

**The page says what it is.** A build for the preview carries the day in `site.config.json`. The top bar then reads "Saved day, not live · 10 Nov 2026" in place of an age, in the page's own HTML, and the clock's panel says it does not update. Late and paused notices are off, because they describe a feed. Every answer tells search engines to stay away.

**The news is never committed.** `apps/jobs/reader/edition.py` packs a day on the owner's machine: only files the edition's manifests name, the search built from them, and the two maps. The owner puts the pack in a release of a private repository. The workflow reads it with a key that can read that repository alone, and checks it against the SHA-256 in `apps/web/free-preview/edition.json`. It never becomes a build artifact, since those are public here.

**Nobody but the owner starts it.** `.github/workflows/free-preview.yml` has a manual trigger only. It needs a merged day in `edition.json`, the repository variable `FREE_PREVIEW`, the rule on `main` (ADR-0038), and an approval in the protected environment `free-preview` that holds the two keys. Without them it prints what is missing and stops. A preview that fails its checks is taken down again. One whose upload failed changed nothing, so what was up stays. A second run of an old commit is refused once `main` approves another day, so it cannot bring an outlet back.

**Taking it down waits for nothing but the approval.** It needs no switch, no rule and no install, and it is red unless the address answers `404`. Green has to mean that the headlines are gone.

## What "rights-cleared" means here

The plan's rule is a search engine, not a clipping service (master plan §7): a headline, the outlet's name, the time and a link; never article text or pictures. Nobody has granted a licence for the headlines, and no practical check would obtain one for thousands of outlets. So the approval is a decision about how to treat them, and only the owner can make it. This is a summary of the choice, not legal advice.

The saved day of 10 November 2026 can be shown three ways (research: counted on the saved edition, among the 145,144 headlines the reader's search holds):

| | Headlines | What the owner approves |
|---|---|---|
| **A. The day as collected** | All of them, original language | Showing third-party headlines as a search engine does, each with its outlet and a link, credited to GDELT, with removal on request within 72 hours |
| B. Outlets we have read the rules of | 86 outlets with a policy on file: 7,926 headlines, in about a fifth of the places | The same, for a short list; most of the globe would have dots and no headlines |
| C. Openly licensed outlets | 23 candidates, 102 headlines | Little risk and little to see |

Recommended: A, without English lines. The English lines come from a model and may be shown only for outlets whose rules were read in the last 7 days (`apps/jobs/translation/gloss.py`). The readings on file are from 3 December, so none qualifies today. `edition.py` leaves them out unless it is given readings that are still in date.

An outlet that objects is dropped with `--drop-outlets`: its headlines, links and name leave the files. Its dots stay on the map, without text. The packer stops when a name on that list matches no headline, because a misspelt name would leave the outlet in while the owner believes it is gone. Taking everything down is one run of the same workflow.

**How an outlet asks.** Removal on request means little if nobody can make the request. There is one way out for the whole project: a public issue form on GitHub, "Publisher opt-out" (`.github/ISSUE_TEMPLATE/publisher-opt-out.yml`), linked from `/attributions`. It covers all headlines, or only their English translations, and promises 72 hours.

| Way to ask | For | Against |
|---|---|---|
| **A public issue form** (chosen) | No personal address on the site, nothing new to run, and a dated record of each request | The outlet needs a GitHub account, and the request is public. The form says so first |
| A published e-mail address | The easiest for an outlet | The project has no address of its own without a domain, and a personal one would be public for good |
| A form on the site | No account needed | A server, a store of personal details and a spam problem, for a site that has none of them |

The owner agrees to this by merging the first day. Add an address when there is a domain.

## Evidence

Nothing has been published. What ran, on 2026-12-21, on the owner's machine:

- The packer on the real saved day, and its tests on invented data. One test packs a day without an outlet and searches every file for its name; it fails if the outlet is dropped from the rows alone.
- The Worker in Cloudflare's local runtime (`wrangler dev`) with the real day and the real maps. 1,732 files, every live file and a tenth of the search files, came back byte for byte the same. The deploy's own checks passed on pages, headers, script policy, the day in the data, map ranges and headline ranges.
- The same runtime on invented data, as a test in CI (`apps/web/hosting/free-preview.spec.ts`).

That run found two defects the unit tests had missed, both fixed and now covered: the Worker's main file exported a constant, which stops the runtime from starting, and the redirect described above.

- The built preview in Chrome on 21 December 2026, at 390×844, 1440×900 and 2560×1080: no failed request, no console error, no sideways scroll, and the label in view at each size. The look found two places that still spoke of the latest news. Both now speak of the saved day.
- Opening the page made 20, 32 and 46 Worker requests at those sizes (research: one visit each, first 12 seconds, empty cache). At 46 each, the free 100,000 a day is about 2,100 openings. Moving the map and reading on add more. The day packed again on 23 December takes 49 on a desktop and 27 on a phone (research, one visit each); a worldwide search adds none, because its files are static.

Not shown: the address on Cloudflare's own network, and the processor time per request there.

## Consequences

The preview costs nothing and commits the owner to nothing: deleting the Worker ends it. Cloudflare describes `workers.dev` as meant for personal or hobby projects, which this is until Phase 2. The Worker is the preview's alone. When R2 holds the data, the site reads ranges from there and this Worker, its parts and its workflow can be deleted.

The daily limit is the thing to watch. If the preview is shared widely, the fallback is slower maps and no new headlines until midnight UTC, never a bill. The page says so, and offers no retry that could not work. `/stats` and `/cost` say that a saved day has no live figures.

Revisit when R2 is switched on, when Cloudflare's static hosting starts answering ranges, or if the limit is reached.

## Amended 23 December 2026: the page reads whole static files

**Why.** The Worker answered every read of the maps and of the day's files, and each answer counts against the 100,000 a day. An opening took 27 of them on a phone and 49 on a computer, and someone who looked around took 125 to 255 (research). At that rate a few hundred visitors who look around use up the day.

**What changed.** Static files cost nothing, so a saved day now asks for those.

- **The day's files** lie under `/data/day/<day>/` in the upload, a path without `=`, and the page asks for them there. The packed day, its manifests and `edition.json` stay as they are: `assemble.ts` moves the files, and `dayFetch` turns the address that a manifest names into the static one.
- **The two maps** are stored in parts of 32 KiB. The page works out which parts hold a tile and reads them whole (`apps/web/src/globe/map-parts.ts`).
- **The Worker** still answers a piece of a headline file, which the reader asks for when a step reaches its 250 kB. It also still answers every address it had before, so a page that is open while an update goes up keeps working.
- **A live site changes nothing.** It reads byte ranges from R2 at the addresses the manifests name.

**The part size** comes from the map ranges recorded on that walk, replayed for each size (research, a phone in Chromium):

| Part | Files for the maps | Opening: reads, kB | Walk: reads, kB |
|---|---|---|---|
| Byte ranges, as before | | 10, 679 | 118, 8,434 |
| 16 KiB | 3,222 | 43, 704 | 236, 3,866 |
| **32 KiB** | 1,611 | 23, 753 | 131, 4,292 |
| 64 KiB | 806 | 13, 851 | 74, 4,849 |
| 128 KiB | 404 | 8, 1,048 | 42, 5,505 |

The replay reads each part once, as a browser that keeps files does. The byte ranges in the first row were not kept, because that measuring browser distrusted the certificate.

**What it gives** (research: the real day in Cloudflare's local runtime, 80 ms added to every answer, one walk each; the walk is an opening, two searches, a jump to a headline's place, and Back):

| | Counted before | Counted after | Everything read before, kB | After, kB |
|---|---|---|---|---|
| Opening, phone, Chromium | 27 | 0 | 2,624 | 2,673 |
| Opening, computer, Chromium | 49 | 0 | 3,529 | 3,730 |
| Walk, phone, Chromium | 125 | 0 | 9,473 | 8,385 |
| Walk, computer, Chromium | 255 | 0 | 12,665 | 14,940 |
| Walk, phone, WebKit | 126 | 0 | 10,095 | 8,449 |
| Walk, computer, WebKit | 192 | 0 | 10,143 | 10,016 |

Chromium reads the byte ranges of one address one after another, and separate files side by side. So with parts it fetches more tiles while the globe is still turning: on the way to the first search's place the computer read 53 parts that the old page had never asked for. That is most of the computer's extra in Chromium. The rest is parts read again after a tile was cancelled.

The price is on a very slow line. At 400 kbit/s the phone's globe was ready about four seconds later than with byte ranges, after 62 s and not 59 (research, one visit each, both with the hours loaded together).

**What the trial found.** Static hosting gives an `.arrow` file no type and packs it with gzip on the way. The reader refuses a packed headline file, so the globe came up and no headline did. `_headers` now gives those files a type and forbids packing them. `apps/web/scripts/smoke.ts` reads the maps' parts and a headline file the way the page does, and refuses a packed one, so a deploy with this fault is taken down again.

**Not shown.** All of this ran in Cloudflare's local runtime, not on its network. The checks after a deploy read the same addresses from outside, and the Worker answers none of them, so a rule that sends them to it fails the deploy.
