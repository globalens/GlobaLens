# bench

Benchmark and measurement scripts. A number in `metrics/ledger.jsonl` is produced by a
`mise run bench:<name>` task and by nothing else.

| Script | Task | What it measures |
|---|---|---|
| `smoke.py` | `bench:smoke` | Nothing: a placeholder that proves the wiring |
| `parse_bench.py` | `bench:parse` | Rows per second of `packages/gdelt` on one core, from unzipped bytes to lean rows |

`mise run bench:parse` on its own runs on synthetic rows, which shows that the benchmark
works and is not a result. For a result, give it real GKG files and, to record it, the ledger:

    mise run bench:parse -- --ledger metrics/ledger.jsonl /path/to/gkg/files

Real GKG files are public and free, and they are never committed: keep them outside the
repository.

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
