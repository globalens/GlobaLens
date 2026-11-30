# metrics

The record every published number comes from. A number that is not in the ledger does not go
into the README or the docs.

## `ledger.jsonl`

One measured value per line, appended by a `bench/` or `evals/` script, never edited by hand.
The fields are the plan's (§13):

| Field | What |
|---|---|
| `metric` | What was measured, as one name |
| `value`, `unit` | The number and its unit |
| `ci` | Its interval, or null |
| `commit` | The commit the script ran on; `+dirty` when the working tree had changes |
| `dataset_version` | What it was measured on, specific enough to tell two inputs apart |
| `script` | The script that wrote the line |
| `ts` | When, in UTC |
| `label` | `measured`, `research` or `illustrative` |
| `source` | `production` (real data) or `synthetic` |
| `detail` | Everything else the script knows: counts, percentiles, budgets, the host |

The first lines are the data plane's (Phase 1 task 11, `bench/data_plane.py`): cold-start bytes,
bytes per update, title-shard bytes, the compression of the shards, and R2 writes per interval.
They are local-store measurements: the size of each object as stored in a folder, with no HTTP,
no edge and no cache, which their `detail.store` says. The same measurements on the bucket's
`r2.dev` address wait for R2.

## `claims.yml`

Each entry selects one measured ledger line by its metric name and the SHA-256 of that line’s original UTF-8 bytes, excluding the newline. The label and measurement conditions are editorial. The number, unit and input classification come directly from the selected line. The public README links to the current line number. A changed or ambiguous receipt requires review.

Run `uv run python metrics/readme.py --write` to regenerate the marked README table. Running the command without arguments checks it. The workspace test also checks the committed README and its receipts. A benchmark appends new measurements, and a reviewed change to `claims.yml` selects which ones to show. The live operational and billing feeds on `/stats` carry their own reporting cutoffs.

The repository already uses Python and PyYAML for checked-in generated data. A static table needs neither a template engine nor an execution step inside the README. [Cog’s embedded-code model](https://cog.readthedocs.io/en/latest/) · [GitHub Markdown table syntax](https://github.github.com/gfm/#tables-extension-)
