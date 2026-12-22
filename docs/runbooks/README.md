# Runbooks

What the owner does to go live, and what to do [when an alarm sounds](#when-an-alarm-sounds).

## What the owner does, in order

Everything below is built and switched off. Each part does nothing until its steps are done, and says what is missing. The steps are the owner's alone: they make accounts and keys.

### Part 1: free, with no card

| | What you get | Cost | Steps |
|---|---|---|---|
| 1 | **The free preview:** one saved day of news that people can open | $0 | [free-preview.md](free-preview.md) |
| 2 | **A page for each pull request,** on invented news | $0 | [previews.md](previews.md) |

Either can go first, and neither needs anything from part 2. They share the first two things: a `workers.dev` name, and two repository variables, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_WORKERS_SUBDOMAIN`.

### Part 2: the live site

Cloudflare asks for a card before storage can be used. At this size it stays free. The server is the part that costs money each month.

| | What you get | Cost | Needs | Steps |
|---|---|---|---|---|
| 3 | **Storage,** changed through pull requests | $0, card on file | | [infrastructure.md](infrastructure.md) |
| 4 | **The site knows its addresses:** one pull request | $0 | 3 | [site.md](site.md), step 4 |
| 5 | **The map in storage** | $0 | 3, 4 | [basemap.md](basemap.md) |
| 6 | **The server,** which fetches and publishes the news | $4.54 to $5.35 a month | 3 | [server.md](server.md) |
| 7 | **The site,** up from each release | $0 | 3, 4, 5, and news in storage from 6 | [site.md](site.md) |

### Every switch and key

| Repository variable | Turns on |
|---|---|
| `FREE_PREVIEW` | The free preview |
| `SITE_PREVIEWS` | Pull request pages |
| `INFRASTRUCTURE` | Plans and applies |
| `BASEMAP_PUBLISH` | Map publishing |
| `SERVER` | Installing the server, or starting it again |
| `SITE_DEPLOY` | The site |

Set any of them to `off` to stop that part. Three more hold settings: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKERS_SUBDOMAIN` and `GL_NOW_JSON`; and `PREVIEW_EDITION_REPO` belongs to the free preview.

| Environment | Who may use it | Holds |
|---|---|---|
| `free-preview` | `main`, after your approval | 2 keys |
| `site-preview` | Pull requests, after your approval | 1 key |
| `infrastructure-plan` | Pull requests, after your approval | 4 secrets: three that can only read, and the state passphrase |
| `production` | `main` only. Merging is the approval | 7 keys, and the server's ([server.md](server.md), step 8) |

**Make an environment before its switch goes on.** GitHub creates a missing one without protection. What each key can do, and where it lives: [secrets.md](../secrets.md). Keys last 90 days, so set a reminder: a run with an expired key fails and changes nothing.

## When an alarm sounds

One page per alarm: what it means, how to tell what is wrong, and what to do.

There is no shell on a node, by design ([first boot](../../deploy/firstboot/README.md)). You see
a node through its alarms, `/stats` and the public files, and you act on it in three ways: merge
a pull request that CI deploys, reboot it in the provider's control panel, or rebuild it.

| Alarm or symptom | Page |
|---|---|
| Healthchecks.io says the **feed** check is down | [Ingest stalled](ingest-stalled.md) |
| The **feed** check says that a file is damaged and its repair fails, or `/stats` counts damaged files | [Damaged file](damaged-file.md) |
| The server's disk or database is gone, or the server was rebuilt | [Database lost](database-lost.md) |
| Healthchecks.io says the **backup** check is down | [Backup failed](backup-failed.md) |
| Healthchecks.io says the **releases** check is down | [Put the server online, "When something goes wrong"](server.md#when-something-goes-wrong) |
