# Put the site up, and go back

The site lives at `https://globalens.<your name>.workers.dev`. It goes up when a change to `deploy/prod.lock` is merged. How and why: [ADR-0038](../adr/0038-production-through-ci.md). Only the owner can do these steps.

**Cost: $0.** Cloudflare serves static files free and without limit. The storage and the server behind it are not free ([the list](README.md)).

It needs storage first ([infrastructure.md](infrastructure.md)), and news in it from the server, because the site reads its map and its news from there.

## Once

Do [steps 1 and 2 of the list](README.md#step-1-only-you-can-change-main) first: the rule on `main`, the address and the key.

1. **Save the key.** In the environment `production` (made in [infrastructure.md](infrastructure.md), step 4, for `main` only), add the secret `CLOUDFLARE_WORKERS_TOKEN`.

2. **Set the repository variable** `SITE_DEPLOY` = `on`.

3. **Tell the site its addresses.** A pull request to `apps/web/site.config.json`:

   ```json
   "production": {
     "site": "globalens.<your name>.workers.dev",
     "dataPlane": "https://<the cdn_r2_dev_domain that storage printed>/"
   }
   ```

   Merging it also lets the browser read the storage from that address: the storage stack takes the name from this file. Wait for that `infrastructure` run to finish.

4. **Publish the map** ([basemap.md](basemap.md)). Without it the checks fail on "map ranges".

5. **Merge the release,** once the server has written news. `images.yml` opens a pull request from `deploy/next-release` that names the commit. Merging it puts the site up. The server follows the same file.

## What a run does

It builds the commit that `main`'s lock names, notes the version that is live, puts the new one up, and checks the address from outside for up to five minutes: every page, the security headers, the script policy, map and headline ranges, and that the newest news is under 90 minutes old.

- **The site is at fault:** the version from before goes live again, and the same checks run on it. The run is red. A bad version can be up for a few minutes.
- **Only the news is old:** the new site stays up and the run is red. The version from before would show the same news.
- **The first deploy** has nothing to go back to. If its checks fail, it stays up and the run says so.

## Go back by hand

- **Through the lock (lasting):** revert the pull request that changed `deploy/prod.lock`. The site and the server both return to that release.
- **At once:** Cloudflare, Workers & Pages, `globalens`, Deployments, choose the earlier version, Rollback. The next merge to the lock replaces it.

## When something goes wrong

| The run says | Do |
|---|---|
| Skipped | Set what it names |
| `is back and passes them` | The site is safe on the version before. Read which check failed, fix it, and merge a new release |
| `probably STILL LIVE` | The bad version is up, and going back failed. **Go back by hand now** (above, "At once"), choosing the version you know is good. Do it before the next release: that run would note the bad version as the one to return to |
| `does not pass them either` | Neither version is sound, or something they share is not: storage, the map, Cloudflare. Look at the site, then choose an older version by hand |
| `The first deploy did not pass its checks` | Fix it and merge a new release, or delete `globalens` in Workers & Pages |
| `its news is old` | The site is fine and the server is behind. Fix that. Nothing here needs another run |
| `names … by now` | You pressed "Re-run" on an older release. Nothing went up. Start a new run instead: Actions, `site`, Run workflow |
| `the site may not read this file (no CORS header)` | Step 3 has not reached storage. Run `infrastructure` from `main` |
| `Authentication error` | The key expired. Make a new one and replace it in every environment that has it |

To stop deploys, set `SITE_DEPLOY` to `off`. The site that is up stays up.
