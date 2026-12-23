# Runbooks

What the owner does to go live, and what to do [when an alarm sounds](#when-an-alarm-sounds).

## What the owner does, in order

Everything below is built and switched off. Each part does nothing until its steps are done, and says what is missing. The steps are the owner's alone: they make accounts, rules and keys.

### Step 1: only you can change main

Merging is the approval here: a merge can publish a day of news, change storage or put the site up. So `main` must take changes through a checked pull request that you merge, and in no other way. Every workflow that holds a key asks GitHub for this rule first, and does nothing without it. **Cost: $0. About five minutes.**

It takes two rules. Someone who may pass a rule passes all of it, and nobody should pass the checks.

1. In this repository: Settings, Rules, Rulesets, New ruleset, **New branch ruleset**.
   - Name `main: checked pull requests`. Enforcement status: **Active**. Bypass list: leave it empty.
   - Target branches: Add target, Include by pattern, `main`.
   - Tick **Restrict deletions**, **Block force pushes**, **Require a pull request before merging** and **Require status checks to pass**.
   - Required approvals: **0**. Pull requests here are opened with your login, and GitHub lets nobody approve their own, so 1 would lock you out.
   - Status checks: Add checks, type `ci-ok`, and choose it.
   - Create.
2. Again **New branch ruleset**.
   - Name `main: the owner merges`. Enforcement status: **Active**.
   - Bypass list: Add bypass, **Repository admin**, then change "Always allow" to **For pull requests only**.
   - Target branches: `main`, as above.
   - Tick **Restrict updates**, and untick everything else.
   - Create.

To check it, run this from the repository's folder. It prints what is missing, and nothing when all of it is there:

```bash
GITHUB_REPOSITORY=globalens/GlobaLens python3 -I infra/ci/guard.py main
```

Three things to know afterwards:

- The second rule stops every merge that doesn't use your right as the repository's admin. On the command line that is `gh pr merge <number> --merge --admin`; without `--admin` GitHub answers "the base branch policy prohibits the merge". The first rule has no bypass, so `ci-ok` must be green either way.
- Pull requests that a workflow opens (a new map, a release) start no checks by themselves, and `ci-ok` is now required. Press **Approve workflows to run** on them, then merge.
- If CI itself is broken and the repair cannot pass it, set the first ruleset to "Disabled", merge the repair, and set it back to "Active".

GitHub's pages: [making a ruleset](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository), [what each rule does](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).

### Step 2: one address and one key

The free preview, the pull request pages and the site share these. **Cost: $0, with no card.**

1. **Choose the address.** Cloudflare dashboard, Workers & Pages. The first visit asks for a `workers.dev` subdomain. Pick the name people will see. Choose the Free plan if it asks.
2. **Make one key.** My Profile, API Tokens, Create Token, Create Custom Token: Account · Workers Scripts · **Edit**, for your one account, 90 days, and nothing else. Cloudflare shows it once. Keep it in your password manager: each part below asks you to paste it into one more place, always as `CLOUDFLARE_WORKERS_TOKEN`.
3. **Set two repository variables.** In this repository: Settings, Secrets and variables, Actions, Variables. `CLOUDFLARE_ACCOUNT_ID` is in the right-hand column of Workers & Pages, and it is not a secret. `CLOUDFLARE_WORKERS_SUBDOMAIN` is the name from 1, without `.workers.dev`.

The key can change any Worker in the account, because Cloudflare has no narrower permission. It cannot touch storage, billing or DNS. If it leaks, delete it in Cloudflare: that stops all three parts at once.

### Part 1: free, with no card

| | What you get | Cost | Steps |
|---|---|---|---|
| 1 | **The free preview:** one saved day of news that people can open | $0 | [free-preview.md](free-preview.md) |
| 2 | **A page for each pull request,** on invented news | $0 | [previews.md](previews.md) |

Either can go first, and neither needs anything from part 2.

### Part 2: the live site

Cloudflare asks for a card before storage can be used, and storage costs a little once it holds more than 10 GB. The server is the larger monthly cost.

| | What you get | Cost | Needs | Steps |
|---|---|---|---|---|
| 3 | **Storage,** changed through pull requests | Cents a month at first, and more as the archive grows ([how much](infrastructure.md)) | | [infrastructure.md](infrastructure.md) |
| 4 | **The site knows its addresses:** one pull request | $0 | 3 | [site.md](site.md), step 3 |
| 5 | **The map in storage** | Under a cent a month | 3, 4 | [basemap.md](basemap.md) |
| 6 | **The server,** which fetches and publishes the news | $4.54 to $5.35 a month | 3 | [server.md](server.md) |
| 7 | **The site,** up from each release | $0 | 3 to 6 | [site.md](site.md) |

### Every switch and key

| Repository variable | Turns on |
|---|---|
| `FREE_PREVIEW` | The free preview |
| `SITE_PREVIEWS` | Pull request pages |
| `INFRASTRUCTURE` | Plans and applies |
| `BASEMAP_PUBLISH` | Map publishing |
| `SERVER` | Installing the server, or starting it again |
| `SITE_DEPLOY` | The site |

`off` stops new runs of that part. **It does not remove what is already up:** a preview, a page or a site stays until it is deleted, as its own page here describes. Three more variables hold settings: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKERS_SUBDOMAIN` and `GL_NOW_JSON`. `PREVIEW_EDITION_REPO` belongs to the free preview.

| Environment | Who may use it | Holds |
|---|---|---|
| `free-preview` | `main`, after your approval | The key from step 2, and one that reads the saved day |
| `site-preview` | `main` only | The key from step 2 |
| `infrastructure-plan` | Pull requests, after your approval | Four secrets: three that can only read, and the state passphrase |
| `production` | `main` only. Merging is the approval | Seven secrets, the key from step 2 among them |
| `server` | `main`, after your approval | The server's own ([server.md](server.md), step 8) |

**Make an environment before its switch goes on.** GitHub creates a missing one without protection. What each key can do, and where it lives: [secrets.md](../secrets.md).

**How long keys live.** The keys that GitHub uses for its own runs last 90 days, so set a reminder: a run with an expired key fails and changes nothing. Two kinds have no end date: the storage keys of the server, because it would stop publishing on the day one ended ([how to change them](server.md#change-the-servers-storage-keys)), and OVH's key, which must work on the day you need a rebuild.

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
