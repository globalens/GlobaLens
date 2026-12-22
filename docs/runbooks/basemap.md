# Publish a new map

The site's map is two files named after their content. A new one is uploaded first, and then a pull request changes the names the site uses. How and why: [ADR-0038](../adr/0038-production-through-ci.md).

**Cost: under a cent a month.** A map is about 53 MB. Past the 10 GB that storage gives free, each one costs about a tenth of a cent a month. Old maps stay, so that going back works.

It needs [the rule on `main`](README.md#step-1-only-you-can-change-main), storage ([infrastructure.md](infrastructure.md)), and the storage's address in `apps/web/site.config.json` ([site.md](site.md), step 3).

## Once (the owner)

1. **Make a key.** Cloudflare, R2, Manage API tokens: **Object Read & Write**, bucket `globalens-cdn` alone, 90 days. Save its two halves in the environment `production` (made in [infrastructure.md](infrastructure.md), step 4) as `R2_CDN_KEY_ID` and `R2_CDN_KEY_SECRET`.
2. **Set the repository variable** `BASEMAP_PUBLISH` = `on`.
3. **Let workflows open pull requests:** Settings, Actions, General, "Allow GitHub Actions to create and approve pull requests". The release workflow needs it too.

## Each time

1. Actions, `basemap-publish`, Run workflow, branch `main`. Leave `newest`, or name a daily build such as `20261128.pmtiles`. Protomaps keeps each one for a limited time.
2. It builds both files, uploads them, and reads them back through the public address.
3. It opens a pull request with the new hashes. Press **Approve workflows to run**, look at the map in the checks, and merge.
4. The next release of the site uses the new map.

**The very first time,** run it even though `pins.json` already names a map: that one was built on a laptop and is not in storage. The run publishes a new build and proposes its hashes. Merge that before the site's first release.

## Go back

Revert the pull request. The old files are still in storage.
