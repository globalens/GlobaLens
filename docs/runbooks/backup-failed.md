# Backup failed

The **backup** check on Healthchecks.io is down: last night there was no good backup of the ledger.
Nothing is wrong with the site. If the database were lost now, the server would use an older backup
and the public journal, so this can wait until the morning. It should not wait a week.

## What the check watches

A timer on the server runs the backup at 02:40 UTC. The job stores an encrypted copy, reads it back,
decrypts it and compares every table with its hash. Only then does it report success.

## Set the check up (once)

In Healthchecks.io, on the free plan ($0): add a check named `backup`, schedule **Simple**, period
**1 day**, grace **6 hours**. Its ping address is the `backup_ping_url` secret
([secrets](../secrets.md)).

## What to do

**The event is a failure with a message.**

| The message says | Do |
|---|---|
| `ClientError`, or another error's name | The bucket refused. Check the `r2_exports_write_*` credential in Cloudflare: it needs Object Read & Write on `globalens-exports` |
| `age refused` or `age could not run` | `backup_key` is not a valid age key, or the newest release broke the image. If the newest merged change touched the image, revert it |
| `nothing to back up` | The server has never published, or lost its database and has not recovered. Go to [Database lost](database-lost.md) |
| `is not what was backed up` | The bucket returned other bytes than were stored. See Cloudflare's status page |

**Silence.** The timer did not run or the start-up check refused.

- The **feed** check is down too: the server is the problem. Go to [Ingest stalled](ingest-stalled.md).
- Only this check is down: look at `deploy/prod.lock`. A drill that lists `backup` stops the timer. If
  it does not, reboot the server from the provider's panel: a missed backup is made when it comes up.

The check goes green with the next good backup.
