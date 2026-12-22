# Ingest stalled

The **feed** check on Healthchecks.io is down: new headlines have stopped reaching the site, from
the English stream, the translated stream or both. The site stays up and shows the age of what it
has.

## What the check watches

The publisher reports every five minutes, and at once when something changes
([`worker/freshness.py`](../../apps/worker/src/worker/freshness.py)).

| The publisher sends | When |
|---|---|
| Success | The newest published file **with articles in it** is under 50 minutes old, for **both** streams |
| Failure, naming the stream | Either is older. A publisher that has just started waits 10 minutes first, because it may be catching up |
| Nothing | The publisher is not running, or cannot reach its database |

The hourly tidy-up commits without new data, and GDELT can publish a valid file with no articles.
Neither counts as a sign of life.

**Why 50 minutes.** GDELT puts the English file of a quarter hour up some minutes before that
time and the translated file some minutes after it. Over the days measured, the newest file on
offer was never older than the figure in `metrics/ledger.jsonl`
(`gdelt_gkg_newest_file_age_max_minutes`; `mise run bench:feed-lateness` measures it again). The
limit lets a stream miss one file, or run 25 minutes later than usual, without an alarm. If GDELT
falls further behind than that, the alarm is right: visitors are not getting news.

## Set the check up (once)

In Healthchecks.io, on the free plan ($0): add a check named `feed`, schedule **Simple**, period
**5 minutes**, grace **25 minutes**, and point its notification at your phone. Its ping address is
the `healthcheck_url` secret ([secrets](../secrets.md)). With these values a dead publisher is
noticed 30 minutes after its last report, and a stopped stream within an hour of its last file.
If both happen, it can take 80 minutes: a stream stops, and the server dies just before the alarm
for it was due. A longer grace makes that longer still.

## Find out what is wrong

Open the check and read its last event.

**The event is a failure with a message.** The message has a line for each stopped stream.

- *"the poller has seen nothing newer from GDELT"*: open
  <http://data.gdeltproject.org/gdeltv2/lastupdate.txt> (English) or
  <http://data.gdeltproject.org/gdeltv2/lastupdate-translation.txt> (translated). The 14 digits in
  the file names are the newest quarter hour on offer, in UTC.
  - The digits are as old as the message says: **GDELT has stopped.** Go to step 1.
  - The digits are recent: the poller on the node has stopped. Go to step 2.
- *"GDELT has listed files up to …, so they are stuck on this node"*: the poller works and the
  download, the load or the publishing does not. Go to step 2.
- *"the files published since, up to …, have no articles"*: everything here works, and GDELT is
  sending empty files. Go to step 1.

**The last event is a success, and then silence.** The publisher, its database or the whole node
is down. Go to step 2.

## What to do

1. **GDELT has stopped.** Nothing to repair. The poller keeps asking, picks up every file that
   appears, late ones included, and the check goes green by itself. If it lasts more than a day,
   say so on the site.
2. **The node has stopped.** Look at the provider's status page and control panel. If the machine
   is off or unreachable, start it or wait for the provider. If it is running, reboot it from the
   panel. Every service starts again by itself, takes up where the ledger says it was and fetches
   the files it missed. Allow 15 minutes.
3. **Still down after the reboot.** Look at the newest merged change to `deploy/prod.lock`. If the
   trouble began with it, revert it in a pull request. Otherwise rebuild the node.

When the check is green again, `/stats` shows the missing quarter hours filling in.

## After the first real start: time the first pass

A publisher that has just started asks the store about every object of the last 24 hours before it
writes `now.json`. The deployer gives that first pass 25 minutes. Nobody has timed it against the
real store, so 25 minutes is an estimate. Do this once, after the first start with a full day of data:

1. Open `now.json` and then the object that its `journal` names. The pass took the time from
   `started_at` to `written_at`. Use the first pass after the start, not a later one.
2. Take its `heads`, the number of objects it asked about, from `objects` in the table `publish_pass`
   of the next backup ([how to open one](database-lost.md#look-inside-a-backup)).
3. Record both in `metrics/ledger.jsonl`.

**Under about 10 minutes:** keep the 25 minutes and change nothing. **Over that:** open an issue to
build the bucket listing, which replaces the questions about single objects with a few lists of 1,000
names. It is not built, on purpose, until this number asks for it.
