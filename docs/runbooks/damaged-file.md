# Damaged file

One quarter hour of one stream is missing from the site because its stored files are damaged or
gone. Everything else is being published. The system leaves such a file out by itself and a worker
rebuilds it by itself, normally within a minute
([ADR-0040](../adr/0040-damaged-files-are-set-aside.md)).

## What you see

- **`/stats`** has two counts: *Damaged files left out now* and *Damaged files repaired in seven
  days*. A file is counted too if its zip was lost before it was ever loaded.
- **The `feed` check** goes down and comes back up five minutes later. That is on purpose: the
  message is sent once per file, and only for a file that is still not repaired after an hour. After
  a restart of the publisher it is sent again. The message names the stream, the quarter hour and
  the reason.

## What to do

**Left out now is 0.** Nothing. If *repaired* keeps growing, the store is losing or damaging
objects: look at Cloudflare's status page and at the R2 bucket's lifecycle rules.

**The check named a file.** Read the reason in the event.

| The reason says | Do |
|---|---|
| `download failed` | Nothing yet. The stored zip is gone or damaged and GDELT does not answer for this file. It is tried again, at most 6 hours apart |
| `differ from the listing` | The same. GDELT now serves other bytes than it listed |
| `rebuilt, but …` | The store does not keep what is written. Check Cloudflare's status page, then the lifecycle rules on `lake/` |
| `every name …` | The store returned damaged bytes for eight names in a row. Treat it as the row above |
| `cannot be opened` or `fail the contract` | The zip is bad, or this release cannot read it. If the newest merged change touched the parser, revert it in a pull request |

If the file cannot be rebuilt, it stays missing. It leaves the public window after a day and the
rest of the site is not affected. It stays in the count on `/stats`.

**The `feed` check stays down and names a stopped stream instead.** Eight damaged files at once stop
publishing on purpose. Go to [Ingest stalled](ingest-stalled.md), and suspect the newest change to
`deploy/prod.lock` first, then the store.
