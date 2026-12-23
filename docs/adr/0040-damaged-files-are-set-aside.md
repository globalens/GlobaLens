# ADR-0040: A damaged file is set aside and rebuilt, not waited for
Status: proposed · 2026-12-21 · Phase 1 · pipeline faults

## Context
The publisher builds each pass from the lake files (Parquet) of the intervals it shows. One missing
or damaged file raised an error, the pass failed, and the next one failed 30 seconds later for the
same reason. Nothing was published until a person removed the cause, and there is no shell on a node
to do that from. A restart reads 24 hours of files, up to 192 pairs, so it is when an old damaged
file would be found.

## Prior
No measurement decides this. We expect it to be rare: the store is meant not to lose objects.

## Options considered
- **Skip the file in memory and log it.** No migration. A restart forgets it, `/stats` cannot count
  it, and nothing repairs it.
- **Move the row back to `verified`, so that tier 1 loads it again.** Uses what exists. But a row
  that was published would leave `published`, which the ledger promises never happens, and would then
  be published a second time under a new number.
- **A new state in the enum.** Every query that asks for `loaded` or `published` would need to learn
  it, and the row would lose which of the two it was.
- **A separate table.** The restore scripts name their tables one by one, and the publisher would
  join it on every read.
- **A mark on the row, beside its state, and a repair by the workers.** Four columns.
- **An operator's command to repair or drop a file.** There is nowhere to run it.

## Decision
The mark on the row.

1. The publisher checks each pair of lake files against the hash in its name and then reads it. If
   that fails it sets `aside_at` and a reason, in a transaction fenced by its pass number, and starts
   the next pass at once. That pass leaves the interval out. An error of the store itself (no
   connection, no permission) is not blamed on the file: the pass fails and is retried, as before.
2. A `work` process takes the marked row under a lease with a token, as tier 1 does. It rebuilds the
   lake files from the stored zip, or downloads the zip again if that is gone, reads them back the
   way the publisher will, and clears the mark. The store never replaces an object, so when a damaged
   one holds the usual name, the good files get a second name and the row stores that. A repair that fails waits 30 seconds, then twice as
   long each time, up to 6 hours, and never gives up.
3. The interval returns with the next pass. If it had been published before, it keeps its pass number
   and time: nothing is published twice in the ledger.
4. The publisher sets a damaged file aside only while fewer than eight from the last 26 hours are.
   With eight or more, the next one it finds makes the pass fail. That many means the store or the
   release is at fault, and the alarm for a stopped feed is then the right one. Tier 1 (point 5) does
   not check this limit, so more than eight can be aside.

5. Tier 1 uses the same mark for a file it has checked and cannot finish: the stored zip was lost or
   damaged after the check and GDELT does not serve a good one, or every name for the lake files
   holds a damaged object. The row becomes `loaded` and set aside in one write fenced by the lease's
   token. It has no lake files yet, and no pass takes it before the repair has made them. Before, such
   a file was tried again every five minutes for ever, and nothing counted it.

`/stats` counts the files left out now and those repaired in seven days. A file still aside after an
hour is reported once on the `feed` check, as a failure followed by the usual successes. Leaving the
check red would hide a stream that stops.

## Evidence
`apps/worker/tests/pg/test_aside.py`; the damage, repair and crash rules in
`apps/worker/tests/pg/test_publish_histories.py`;
`test_one_damaged_file_does_not_stop_the_process_from_publishing_the_rest`, which fails without this
change. For tier 1: `apps/worker/tests/pg/test_tier1.py`, and the rule that harms the store in
`apps/worker/tests/pg/test_histories.py`.

## Consequences
- Visitors miss one quarter hour of one stream for as long as the repair takes. Before, they missed
  everything.
- While a published file is aside, its hour's compaction is rebuilt without it and then with it. That
  is up to two extra rebuilt hours of writes per damaged file, outside the usual write budget.
- A damaged object stays in the lake under a name that no row holds. Whoever reads the lake must take
  the names from the ledger, not from a listing of the folder.
- A file that tier 1 sets aside counts towards the limit of eight, like the others.
- The limit of eight and the waits are design values, not measurements.
- A zip that is damaged in the store and gone from GDELT cannot be repaired. The file leaves the
  public window after a day, stays counted on `/stats`, and is retried every 6 hours.
- Rollback: the release before this one ignores the new columns. A file that is aside at that moment
  stops publishing again, as it did.
