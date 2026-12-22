# Put the server online, and keep it there

After this, merging a pull request that changes `deploy/prod.lock` is all it takes to update the server. How it works: [deploy/README.md](../../deploy/README.md). Only the owner can do these steps, in this order.

**Cost: one VPS-1 at OVH US, $4.54 to $5.35 a month** (the plan's figure: check it on the order page). Everything else here is free. **Time: about an hour and 20 minutes of yours,** and up to an hour of waiting.

## Before you start

1. **Make the rule that only you can change `main`.** Merging is what updates the server, so this rule is what makes a merge your approval. How: [step 1 of the owner's list](README.md#step-1-only-you-can-change-main).
2. **Put storage online:** the buckets exist and `globalens-cdn` has its public address. How: [Switch on storage](infrastructure.md). It also sets the variable `CLOUDFLARE_ACCOUNT_ID`.

## Once

| | Step | Your time | Cost |
|---|---|---|---|
| 1 | Build the first release | 1 min | $0 |
| 2 | Make the four images public | 5 min | $0 |
| 3 | Merge the first release | 5 min | $0 |
| 4 | Order the server | 15 min | $4.54–5.35 a month |
| 5 | Make OVH's key | 5 min | $0 |
| 6 | Make three alarms | 10 min | $0 |
| 7 | Make the storage keys and the backup key | 20 min | $0 |
| 8 | Make the environment `server` | 15 min | $0 |
| 9 | Install | 5 min | $0 |

1. **Build the first release.** Actions, `images`, Run workflow, branch `main`. It builds the four images and opens a pull request from `deploy/next-release`.

2. **Make the four images public.** GitHub makes a new package private, and the server holds no key to it. In the organisation's Packages, open `postgres`, `migrate`, `worker` and `edge`. For each: Package settings, Change visibility, Public. This cannot be undone. They hold only what this public repository builds.

3. **Merge the first release.** Open the pull request, press **Approve workflows to run**, wait for the checks, merge. Nothing happens yet, because there is no server to follow it.

4. **Order the server** on OVHcloud's **US** site: VPS-1 (2 vCore, 4 GB, 40 GB), Debian 13, a US West data centre, month to month, no options. Note its name, such as `vps-1a2b3c4d.vps.ovh.us`.

5. **Make OVH's key** at <https://api.us.ovhcloud.com/createToken/>. Set **Validity** to **Unlimited**: the default is a day, and a rebuild is needed when something is already wrong. Give it these two rights and no others:

   | | |
   |---|---|
   | `GET` | `/vps/<the server's name>/*` |
   | `POST` | `/vps/<the server's name>/rebuild` |

   This key can look at the server and reinstall it. It cannot order, pay or cancel anything.

6. **Make three alarms** at Healthchecks.io, each sending to your phone or mail:

   | Check | Period | Grace | It sounds when |
   |---|---|---|---|
   | `feed` | 5 minutes | 25 minutes | Headlines stop arriving, or the publisher stops ([Ingest stalled](ingest-stalled.md)) |
   | `releases` | 5 minutes | 60 minutes | A release fails (when it has gone back), or the server goes silent. A release says nothing while it proves itself, which can take half an hour |
   | `backup` | 1 day | 6 hours | Last night's backup is missing or bad ([Backup failed](backup-failed.md)) |

7. **Make the storage keys and the backup key.** The storage keys are made in Cloudflare: R2, Manage API tokens. One bucket each, and no other right than the one in the table.

   **Give the first six no end date.** They live on the server. On the day one ends, the server stops reading or publishing, and only a rebuild can give it a new one. You change them once a year instead: [Change the server's storage keys](#change-the-servers-storage-keys). The last one, `bundle`, stays with GitHub and is used only during a rebuild: 90 days. If it has ended, a rebuild stops before it erases anything; make a new one and start again.

   | Token | Bucket | Permission |
   |---|---|---|
   | raw | `globalens-raw` | Object Read & Write |
   | lake, writing | `globalens-lake` | Object Read & Write |
   | lake, reading | `globalens-lake` | Object Read only |
   | cdn | `globalens-cdn` | Object Read & Write |
   | backups, writing | `globalens-exports` | Object Read & Write |
   | backups, reading | `globalens-exports` | Object Read only |
   | bundle | `globalens-boot` | Object Read & Write |

   The backup key is made on your computer: run `age-keygen` (`mise exec -- age-keygen` in the repository) and put the one line that starts with `AGE-SECRET-KEY-` in your password manager. **It must outlive the server:** a rebuilt server needs the same key to read the old backups.

8. **Make the environment `server`.** Settings, Environments, New environment, named `server`. Set it up before you add a secret:

   - **Required reviewers:** you. Leave "Prevent self-review" off, or you cannot approve your own run.
   - **Deployment branches and tags:** Selected branches, `main` only.

   `rebuild` does nothing without a reviewer here. These keys can erase the server, so they are in no other environment. The secrets:

   | Secret | From |
   |---|---|
   | `OVH_SERVICE` | The server's name, step 4 |
   | `OVH_APPLICATION_KEY`, `OVH_APPLICATION_SECRET`, `OVH_CONSUMER_KEY` | Step 5 |
   | `NODE_HEALTHCHECK_URL`, `NODE_DEPLOY_PING_URL`, `NODE_BACKUP_PING_URL` | The ping addresses of `feed`, `releases` and `backup`, step 6 |
   | `NODE_BACKUP_KEY` | The line that starts with `AGE-SECRET-KEY-`, step 7 |
   | `NODE_R2_RAW_ACCESS_KEY_ID`, `NODE_R2_RAW_SECRET_ACCESS_KEY` | raw, step 7 |
   | `NODE_R2_LAKE_WRITE_ACCESS_KEY_ID`, `NODE_R2_LAKE_WRITE_SECRET_ACCESS_KEY` | lake, writing |
   | `NODE_R2_LAKE_READ_ACCESS_KEY_ID`, `NODE_R2_LAKE_READ_SECRET_ACCESS_KEY` | lake, reading |
   | `NODE_R2_CDN_ACCESS_KEY_ID`, `NODE_R2_CDN_SECRET_ACCESS_KEY` | cdn |
   | `NODE_R2_EXPORTS_WRITE_ACCESS_KEY_ID`, `NODE_R2_EXPORTS_WRITE_SECRET_ACCESS_KEY` | backups, writing |
   | `NODE_R2_EXPORTS_READ_ACCESS_KEY_ID`, `NODE_R2_EXPORTS_READ_SECRET_ACCESS_KEY` | backups, reading |
   | `BUNDLE_KEY_ID`, `BUNDLE_KEY_SECRET` | bundle |

   Two more are optional. `NODE_R2_ANALYTICS_TOKEN` (a Cloudflare token with Account Analytics: Read) fills in the usage figures of the daily cost report. Give it no end date: it lives on the server, too. `NODE_TUNNEL_TOKEN` waits for Phase 3.

   Then two repository variables, under Secrets and variables, Actions, Variables: `GL_NOW_JSON` = `https://<the public address of globalens-cdn>/now.json`, and `SERVER` = `on`.

9. **Install.** Actions, `rebuild`, Run workflow, branch `main`, and type `erase the server`. Then approve the run: it waits for you under Review deployments. It checks what it can before it touches the server, and ends when the server publishes: at most an hour. Leave the box about backups alone. If `main` changes before you approve, the run stops and asks for a new one. Look for three signs: the run is green, `feed` and `releases` show a recent ping (`backup` waits for its first night), and the `seq` at the address in `GL_NOW_JSON` goes up with each quarter hour. To try again, start a new run: "Re-run jobs" is refused, because it would use the files of that day.

   **Once the run says "installing", do not cancel it.** Cancelling does not stop OVH. It deletes the file with the server's secrets, and the new server comes up without them and says nothing. If it has happened, wait until OVH has finished, then start a new run.

## A different server

For when the server itself is replaced: a new order, not a reinstallation. **Two running servers would both follow the same lock and both publish,** so the old one stops first. The site stays up meanwhile and says how old its news is.

1. **Stop the old server** in OVH's control panel, and do not start it again. If it still works, do this in the morning, after a green `backup`.
2. Order the new one: step 4 above.
3. Make a new OVH key: step 5 above. The old key only works for the old server's name.
4. In the environment `server`, change `OVH_SERVICE` and the three `OVH_…` keys. **Change nothing else, above all not `NODE_BACKUP_KEY`.**
5. Half an hour after step 1, install: step 9 above. The last green run noted which server it installed. For another one, a run goes on only if nothing was published for 30 minutes. **Leave the old server off until the run is green, even if a run fails:** nothing can tell its news from the new server's. If you did start it again, stop it, and begin at step 5.

   **A run can end red only because the new server took too long.** If the old server is off in OVH's control panel and `seq` still goes up, the new server works. You need no new run: go on with step 6.
6. When the run is green, or the new server works as step 5 says, cancel the old server at OVH and delete its key there.

## If no backup can be used

A rebuild stops when there are backups and it can use none of them. Nothing was erased. Nearly always `NODE_BACKUP_KEY` is not the key they were made with: put the old one back from your password manager, and start a new run.

If that key is gone for good, make a new one (step 7 above), put it in `NODE_BACKUP_KEY`, start the run again and tick **Go on even if no backup can be used**. Everything that was published comes back from the public journal, which takes longer the older the site is. **What only the backups held is lost:** which files never got through, and why. The new server looks for those files again. The old backups stay unreadable. If the run then says that its checks took too long, the site is too old for this way, and it [needs an engineer](database-lost.md#when-it-needs-an-engineer): nothing was erased.

## If `now.json` is missing

A rebuild stops when `globalens-cdn` has a `journal/` and no `now.json`. Something was published, and the file that names the newest pass is gone. Nothing was erased. **Do not tick the box about backups to get past this.** [Open an issue](database-lost.md#when-it-needs-an-engineer): the journal names every pass, so the file can probably be made again.

With the box ticked, the new server begins a new history at pass 1. **Everything published before is lost to the site,** although its files stay in the buckets. Visitors who have the page open keep the old map until they reload it.

## From then on

- **Update:** merge the pull request from `deploy/next-release`. The server notices within two minutes, and has settled within half an hour. A bad release undoes itself, and `releases` says why.
- **Go back to an older release:** revert the pull request that brought the newer one, and merge the revert. `images` will at once propose the newer code again. Leave that pull request open until the cause is fixed.
- **Stop a service for a while:** add `[drill]` with `node = "paid"` and `services = ["publish"]` to `deploy/prod.lock`, in a pull request. Remove it the same way. **While `publish` is stopped, no release goes out,** because a release has to show that it publishes. Remove the stop before the next release, or in the same pull request.
- **Debian's updates** install themselves. If one needs a reboot, the server does it at 04:30 UTC and is back within minutes.
- **Stop everything:** list `poll`, `work` and `publish` there. The rent goes on until you cancel the server at OVH.

## Change the server's storage keys

Do this **once a year**, and **at once if someone may have opened the server.** It takes a rebuild, because nothing else can put a new key on the server. The news stands still for up to an hour, and the site stays up.

1. **Only if someone may have opened the server:** first delete its six storage keys in Cloudflare, and the analytics token if there is one. The server stops publishing at that moment.
2. Make all seven keys of [step 7](#once) again and put them over the old ones in the environment `server`: the server's six, and `bundle`, which lasts 90 days, so after a year it has always ended. If there is an analytics token, make a new one of that, too. Leave `NODE_BACKUP_KEY` as it is: the new server needs it to read the old backups.
3. **Only if someone may have opened the server:** make the three alarms of [step 6](#once) again and put their new ping addresses in the environment. With the old addresses, someone could report that all is well when it is not.
4. Start a rebuild ([step 9](#once)), and wait until it is green.
5. Delete what is left of the old: the seven storage keys, the analytics token and, if you made new ones, the three old alarms.

**The backup key stays even after a break-in.** It opens nothing without a storage key, and those are gone after step 1. Whoever copied backups before that can read them: the names, sizes, checksums and times of the news files, and nothing about a person. A new backup key would make the old backups useless to the new server, too. If you want one all the same, [If no backup can be used](#if-no-backup-can-be-used) says how, and what is lost.

## When something goes wrong

| What you see | What it means | Do |
|---|---|---|
| `releases` says a release failed | The server went back to the last good one and still publishes | Fix the cause. The next release replaces it. To try the same one again, merge any change to the lock, or a revert and then the release again |
| `releases` says the lock cannot be read | The stops and the primary in it are obeyed. The last good release goes on running | Correct `deploy/prod.lock` in a pull request |
| `releases` sounds, and its last message begins with "later" | No network, the registry is down, or the disk is full. Nothing was touched | Nothing for the first hour: it asks again every two minutes. Then do what the message says |
| `releases` is silent, `feed` is fine | The deployer's timer is not running | Reboot the server in OVH's control panel: the timer starts with it |
| All are silent | The server is off, or its network is | OVH's status page, then Reboot in its control panel. Everything starts by itself |
| `rebuild` was skipped, or stopped before "installing" | It names what is missing. Nothing was erased | Do what it says, then start a new run |
| `rebuild` says `GL_NOW_JSON` is not the public address of `globalens-cdn` | It wrote a small file to the bucket and did not find it at that address. Nothing was erased | Correct the variable: the bucket's own public address, then `/now.json` |
| `rebuild` says main has moved on | Something was merged after this run began, and it would have used the older lock. Nothing was erased | Start a new run |
| `rebuild` says another server may be publishing | Something was published in the last half hour, and the last green run did not install the server in `OVH_SERVICE`, or a run has failed since. Nothing was erased | If you replace the server: [A different server](#a-different-server), from step 1. If the old server is off in OVH's control panel and `seq` still goes up, the new server works. You need no new run: go on with step 6 there. If it is the same server and it publishes, you may not need a rebuild. If you do, stop it in OVH's control panel, wait half an hour, then start a new run |
| `rebuild` says `now.json` is missing | There is a history, and the file that names its newest pass is gone. Nothing was erased | [If `now.json` is missing](#if-nowjson-is-missing) |
| `rebuild` says there are backups and none can be used | The key is probably not theirs. Nothing was erased | [If no backup can be used](#if-no-backup-can-be-used) |
| `rebuild` says the checks took more than 5 minutes | Reading the journal took too long. With last night's backup it takes seconds. Nothing was erased | Wait for a night with a green `backup`, then start a new run. If it happens again, [open an issue](database-lost.md#when-it-needs-an-engineer) |
| `rebuild` says OVH answers HTTP 4… to `POST /rebuild` | OVH refused to reinstall the server. Nothing was erased, and a server that worked goes on publishing. But the run had already deleted the note of which server the last green run installed, so the next run cannot tell whose news it sees. It goes on only after half an hour without news | Correct the cause first. With 401 or 403 it is usually OVH's key: make a new one ([step 5](#once)) and put it in the environment `server`. Then, if the server publishes, stop it in OVH's control panel and wait half an hour. Start a new run |
| `rebuild` got no answer from OVH, or OVH did not finish | It may be reinstalling. The run never asks twice | Look at the server's tasks in OVH's control panel before you start it again |
| `rebuild` says the server published nothing | The system is installed, but the first boot or the release stopped | Read the last message of `releases`: a first boot that fails says why there, too. With none at all, it stopped before it had its secrets or the network. Look at the server's screen through OVH's console, then start a new `rebuild`. **A new server takes its first deployer from the newest `main`, whatever release the lock names, so if the rebuild stops there, repair `main` first** |
| `rebuild` says the ledger could not be restored, or R2 does not say whether something exists | The server has published, and its history cannot be read back from the backups and the journal, so the only copy may be on its disk. Nothing was erased | Do not work around it. [Database lost](database-lost.md) lists the causes. If the server still publishes, wait for a night with a green `backup` and try again |
| `releases` says "later: the role guard of … gave no answer" | The new release's check hangs, or Docker cannot remove its container. The server goes on with the release before, and asks again. The third time in a row, the release counts as failed | Nothing until then. After the third time: Reboot the server in OVH's control panel, and then as for a release that failed, in the first row |
| `releases` keeps saying "later: the role guard is still restoring the ledger" | The server lost its database and is reading the journal. It starts over after 40 minutes | Nothing for the first hour. After that, [open an issue](database-lost.md#when-it-needs-an-engineer): the journal is too long for this way |
| `releases` keeps saying "later: the role guard refuses to start here" after a rebuild | The new server cannot read the backups or the journal yet, so it publishes nothing and changes nothing. It asks again every two minutes | [Database lost](database-lost.md), "If the feed check stays down" |

There is no SSH, by design. When nothing else helps, a rebuild is the way out.
