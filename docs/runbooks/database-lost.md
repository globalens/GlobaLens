# Database lost

The server's database is gone or is an old copy: the disk failed, the server was rebuilt, or the
provider restored a snapshot. **The server repairs this by itself.** It rebuilds the ledger from last
night's backup and the public journal, and goes on publishing where it stopped
([ADR-0039](../adr/0039-database-recovery.md)). Your part is to give it a working server.

Nothing that was published is lost or published twice. The site stays up and shows its age meanwhile.

## What you see

The **feed** check goes down, as in [Ingest stalled](ingest-stalled.md): within 30 minutes if the
server is gone. The site says how old its data is.

## What to do

1. **Is the server running?** Look in the provider's control panel. If it is off, start it. If it does
   not start or its disk is gone, start the `rebuild` workflow ([server.md](server.md), step 9). It
   first makes sure that the ledger can be restored, and erases nothing if it cannot. `NODE_BACKUP_KEY`
   must still be the **same** key as before: with another key the workflow stops, and
   [the server's page](server.md#if-no-backup-can-be-used) says what to do.
2. **Do not touch the buckets.** The recovery needs `now.json` and `journal/` in `globalens-cdn` and
   `ledger/` in `globalens-exports`.
3. **Wait for the run to end**, at most an hour; without a rebuild, 15 minutes after the server is up.
   The database is created empty, the publisher's start-up check sees that it is behind and rebuilds
   it. After a rebuild, nothing else starts before that has worked. Otherwise the poller and the
   workers refuse until then and are started again by Docker, at most a minute later.
4. **Check that it worked.** The feed check is green again. `now.json` has a higher `seq` than before
   and a new `written_at`. Quarter hours missed while the server was down fill in over the next hour.
5. **The next morning**, check that the **backup** check is green.

## If the feed check stays down

The start-up check refuses to publish rather than guess. It is asked again every minute or two, so a
cause that goes away needs nothing more.

| Cause | Do |
|---|---|
| You rebuilt without the backups, on purpose ([how and why](server.md#if-no-backup-can-be-used)) | Nothing for the first hour: the journal alone is enough, and only takes longer the older the site is |
| R2 does not answer, or a credential was revoked | See Cloudflare's status page and the `r2_exports_read_*`, `r2_lake_read_*` and `r2_cdn_*` secrets ([secrets](../secrets.md)). Replace the revoked one and rebuild |
| Objects under `journal/` were deleted, and there is no backup newer than the gap | **This needs an engineer.** The history cannot be proven, so the server will not go on by itself. The site stays up with the news it has. Open an issue, as described below |
| The database holds another history | Something else published to this bucket. Find out what before anything else |

## When it needs an engineer

Nothing is urgent for visitors: the site stays up, and says how old its news is. **Do not delete
`now.json`** to get past the check. Browsers ignore lower numbers, so visitors would keep an old map
until they reload.

Open an issue with:

- the line that starts with `guard:` from the publisher's log, if the provider's panel shows it. It
  names the object that is missing or wrong;
- the contents of `now.json`;
- the names and dates of the newest files under `journal/` in `globalens-cdn` and under `ledger/` in
  `globalens-exports`;
- what happened just before: a rebuild, a restored snapshot, a deleted object, a changed key.

Never put a key, a password or a backup file in the issue. The repository is public.

## Look inside a backup

You need the file from `globalens-exports/ledger/` and the key, on your own computer. This decrypts it
and lists its tables:

```bash
age --decrypt --identity backup_key --output ledger.zip 20261221T024000Z.age && unzip -p ledger.zip header.json
```

`last_seq` is the last published pass it holds, and `rows` counts each table.
