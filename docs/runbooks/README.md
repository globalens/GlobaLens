# What the owner does, in order

Everything below is built and switched off. Each part does nothing until its steps are done, and says what is missing. The steps are the owner's alone: they make accounts and keys.

## Part 1: free, with no card

| | What you get | Cost | Steps |
|---|---|---|---|
| 1 | **The free preview:** one saved day of news that people can open | $0 | [free-preview.md](free-preview.md) |
| 2 | **A page for each pull request,** on invented news | $0 | [previews.md](previews.md) |

Either can go first, and neither needs anything from part 2. They share the first two things: a `workers.dev` name, and two repository variables, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_WORKERS_SUBDOMAIN`.

## Part 2: the live site

Cloudflare asks for a card before storage can be used. At this size it stays free. The server is the part that costs money each month, and it has its own path (`deploy/README.md`).

| | What you get | Cost | Needs | Steps |
|---|---|---|---|---|
| 3 | **Storage,** changed through pull requests | $0, card on file | | [infrastructure.md](infrastructure.md) |
| 4 | **The site knows its addresses:** one pull request | $0 | 3 | [site.md](site.md), step 4 |
| 5 | **The map in storage** | $0 | 3, 4 | [basemap.md](basemap.md) |
| 6 | **The site,** up from each release | $0 | 3, 4, 5, and news in storage from the server | [site.md](site.md) |

## Every switch and key

| Repository variable | Turns on |
|---|---|
| `FREE_PREVIEW` | The free preview |
| `SITE_PREVIEWS` | Pull request pages |
| `INFRASTRUCTURE` | Plans and applies |
| `BASEMAP_PUBLISH` | Map publishing |
| `SITE_DEPLOY` | The site |

Set any of them to `off` to stop that part. Two more hold settings: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKERS_SUBDOMAIN`; and `PREVIEW_EDITION_REPO` belongs to the free preview.

| Environment | Who may use it | Holds |
|---|---|---|
| `free-preview` | `main`, after your approval | 2 keys |
| `site-preview` | Pull requests, after your approval | 1 key |
| `infrastructure-plan` | Pull requests, after your approval | 4 secrets: three that can only read, and the state passphrase |
| `production` | `main` only. Merging is the approval | 7 keys |

**Make an environment before its switch goes on.** GitHub creates a missing one without protection. What each key can do, and where it lives: [secrets.md](../secrets.md). Keys last 90 days, so set a reminder: a run with an expired key fails and changes nothing.
