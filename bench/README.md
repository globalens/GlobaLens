# bench

Benchmark and measurement scripts. A number in `metrics/ledger.jsonl` is produced by a
`mise run bench:<name>` task and by nothing else.

| Script | Task | What it measures |
|---|---|---|
| `smoke.py` | `bench:smoke` | Nothing: a placeholder that proves the wiring |
| `parse_bench.py` | `bench:parse` | Rows per second of `packages/gdelt` on one core, from unzipped bytes to lean rows |
| `feed_lateness.py` | `bench:feed-lateness` | How old GDELT's newest GKG file ever gets before the next one is up, from response headers alone; it sets the limit of the stopped-feed alarm |

`mise run bench:parse` on its own runs on synthetic rows, which shows that the benchmark
works and is not a result. For a result, give it real GKG files and, to record it, the ledger:

    mise run bench:parse -- --ledger metrics/ledger.jsonl /path/to/gkg/files

Real GKG files are public and free, and they are never committed: keep them outside the
repository.

## Lens cold title reads

Install the render spike’s locked build tool once with `npm ci --prefix lab/p1-render` and
the web app’s browser with `pnpm --dir apps/web exec playwright install chromium`.
The synthetic smoke run uses only invented titles.

    mise run bench:title-settle
    mise run bench:title-settle -- --data /path/to/frozen/cdn --production --ledger metrics/ledger.jsonl

Pass a frozen publisher output directory containing `now.json` and its immutable `live/` objects.
The script fingerprints the pointer, serves the folder on loopback and blocks off-origin browser
traffic. The browser loads the actual phone point window and decoder once. Each of 100 seeded
uniform-area globe centres and 100 seeded located rows then gets an independent cold query at
the 3,000 km aperture. Browser caching is disabled for every title and hourly-index request.
The output reports counts and aggregate timing bytes. It contains no headlines, links or coordinates.

Pass `--production` for publisher output derived from real source data; other runs are labelled synthetic.
The ledger value is nearest-rank p95 of decoded HTTP bodies, including indices. Encoded bodies
and Chromium’s transfer-size estimate are separate detail fields. Results describe the selected
snapshot, its point window and the local range origin. Hosted CDN behavior, rendering time, and
subsequent `Load older` steps require separate measurements.

## Research scripts

`measure_gkg.py`, `backfill_size.py` and `analyze_masterlist.py` produced the numbers in
`docs/3.0/research/data-gdelt.md`. P1 task 9 moved them here from `docs/3.0/research/scripts/`
and tidied them for the linter and the type checker; what they compute and print is unchanged.
They have no `bench:` task. Each is run by hand on downloaded files, with the usage line at
the top of the file:

    uv run --no-sync python -I bench/measure_gkg.py /path/to/*.gkg.csv.zip
    uv run --no-sync python -I bench/analyze_masterlist.py /path/to/masterfilelist.txt english
    uv run --no-sync python -I bench/backfill_size.py masterfilelist.txt masterfilelist-translation.txt sample.gkg.csv.zip

`measure_gkg.py` keeps its own naive parser on purpose, so that its numbers stay comparable
with the research report. `parse_bench.py` measures the real one.

## Interactive globe on a private replay

`mise run bench:view -- --data /path/to/replay --cohort desktop --runs 20` builds the static export and serves it with its normal loopback Range server. The directory must contain `now.json`, the immutable `live/` tree, and the pinned basemap and admin map. The saved Kyiv view at zoom 4 needs English coverage for the keyboard check. Use `--cohort phone` for the 390 × 844 touch viewport with DPR 3 and Chrome’s 6× CPU throttle. To append aggregate receipts, pass `--source production --ledger metrics/ledger.jsonl` for a real frozen replay, or `--source synthetic` for synthetic input.

Each pair starts a new installed Chrome process and an empty profile, navigates once, then returns to the same URL in that profile. The warm navigation retains Chrome’s cache and starts a fresh application document. The local server and operating system can already have fixture data in memory. The workload uses the app’s map, data readers and regional headline list. Chrome blocks external HTTPS and uses its hardware Metal renderer on the reference Mac. It writes timing and body-size aggregates without storing DOM text, source links, trace files or screenshots.

The SVG measurement uses the globe image’s existing Element Timing `renderTime`. The WebGL measurement ends when the app signals that its map can be shown. Linked rows are timed at their first DOM insertion. The keyboard measurement runs from the actual `[` key event to the radius text update. Opening the mobile list and selecting English must also succeed on every visit. Resource Timing counts encoded and decoded body sizes at the first settled list, including the manifest graph and point shards, title reads, vector tiles, fonts and document-initiated scripts. Timing receipts use the nearest-rank p95 and carry the median, maximum, browser version, CPU rate and renderer. The physical Android render decision and hosted network timings require their own runs. [W3C Element Timing](https://w3c.github.io/element-timing/) · [W3C Resource Timing](https://www.w3.org/TR/resource-timing/)

## Phase 1 late-arrival and recovery checks

Set `GLOBALENS_FIXTURE_WEEK` to the existing private GKG week. For a replay that also retains
the browser inputs, set `GLOBALENS_LATE_EXPORT` to a new private directory outside the checkout.
The test starts disposable PostgreSQL and a loopback S3 origin. All its HTTP clients use fixture
credentials. The export contains private source objects and must stay on the local machine.

```sh
mise exec -- uv run pytest -qs apps/worker/tests/pg/replay_late_writes.py > replay.log
node bench/point-window-replay.mjs "$READER_CHECKOUT" "$GLOBALENS_LATE_EXPORT/post-seal" > day.json
node bench/point-window-replay.mjs "$READER_CHECKOUT" "$GLOBALENS_LATE_EXPORT/outage" > outage.json
mise exec -- uv run python bench/late_write_receipts.py replay.log "$GLOBALENS_LATE_EXPORT" day.json outage.json
```

The reader checkout must contain task 13's production point loader, decoder and local server.
Run `pnpm install --frozen-lockfile` at that checkout's root and
`npm ci --prefix "$READER_CHECKOUT/lab/p1-render"` for the lab's separate locked esbuild
dependency. Install the corresponding Chromium build with
`pnpm --dir "$READER_CHECKOUT/apps/web" exec playwright install chromium`.
The browser receipt records that checkout’s commit and the digest of its input pointers. For cold headline selection, run its
`node bench/title-settle.mjs --data` against each scenario's `objects/cdn` directory, with
`--production`. The mixed-stamp outage report includes all shared PUT attempts separately.
Per-stamp maxima come from the seven isolated daily peak schedules.

## Lens selection and worker transfer

Install the reader and existing `lab/p1-render` dependencies and Playwright Chromium as for the
cold title benchmark. Run the retained frozen publisher through a disposable local HTTP server:

```sh
mise run bench:lens-selection -- --production --data /private/path/to/cdn --baseline a6c50cf
```

Omit `--baseline` to check only the current kernel. The optional revision supplies the previous
scalar query constructor from Git, so keep that commit available locally. The harness uses real
point centroids and fixed randomness. For each cap size and language it reports p50, p95 and
maximum duration after warmup. It logs worker setup and the initial column clone separately.
Warm worker measurements include sending the query and receiving the transferred result. The
desktop uses the full page point allowance and the phone uses its smaller allowance with 6×
page CPU throttling. Browser worker CPU throttling varies with Chromium. This measures selection
only. Use the cold title and end-to-end browser checks for fetch, decode, ranking and paint.

`--ledger metrics/ledger.jsonl` appends aggregate timings with the snapshot digest and commit.
The harness loads point data locally and emits no title or coordinates.

Pass `--readout` to measure registration and repeated live ring counts on the same frozen inputs.
The Playwright `lens-readout.spec.ts` regression gate uses synthetic dense and globe-wide
points at the desktop and phone limits. It runs the calculation on the page so Chromium's
sixfold phone CPU throttle applies directly to the code under test.
