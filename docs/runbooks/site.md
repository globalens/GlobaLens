# Put the site up, and go back

The site lives at `https://globalens.<your name>.workers.dev`. It goes up when a change to `deploy/prod.lock` is merged. How and why: [ADR-0038](../adr/0038-production-through-ci.md). Only the owner can do these steps.

**Cost: $0.** Cloudflare serves static files free and without limit.

It needs storage first ([infrastructure.md](infrastructure.md)), because the site reads its map and its news from there.

## Once

1. **Choose the address.** Cloudflare, Workers & Pages. The first visit asks for a `workers.dev` subdomain. Skip this if the free preview has one already.

2. **Make a key.** My Profile, API Tokens, Create Custom Token: Account · Workers Scripts · **Edit**, your one account, 90 days. Save it in the environment `production` as `CLOUDFLARE_SITE_TOKEN`.

3. **Set two repository variables:** `CLOUDFLARE_WORKERS_SUBDOMAIN` (the name from step 1, without `.workers.dev`) and `SITE_DEPLOY` = `on`.

4. **Tell the site its addresses.** A pull request to `apps/web/site.config.json`:

   ```json
   "production": {
     "site": "globalens.<your name>.workers.dev",
     "dataPlane": "https://<the cdn_r2_dev_domain that storage printed>/"
   }
   ```

   Merging it also lets the browser read the storage from that address: the storage stack takes the name from this file. Wait for that `infrastructure` run to finish.

5. **Publish the map** ([basemap.md](basemap.md)). Without it the checks fail on "map ranges".

6. **Merge the release.** `images.yml` opens a pull request from `deploy/next-release` that names the commit. Merging it puts the site up. The server follows the same file, so do this when both are ready.

For a first deploy before the server has written any news, start the workflow by hand instead: Actions, `site`, Run workflow, and tick "The data is known to be old". There must still be a `now.json` in storage, or the checks on the data fail.

## What a run does

It builds the commit the lock names, notes the version that is live, puts the new one up, and checks the address from outside for up to five minutes: every page, the security headers, the script policy, map and headline ranges, and that the newest news is under 90 minutes old. If a check fails, the version from before goes live again and the run turns red. A bad version can be up for a few minutes.

The first deploy has nothing to go back to. If its checks fail, it stays up and the run says so.

## Go back by hand

- **Through the lock (lasting):** revert the pull request that changed `deploy/prod.lock`. The site and the server both return to that release.
- **At once:** Cloudflare, Workers & Pages, `globalens`, Deployments, choose the earlier version, Rollback. The next merge to the lock replaces it.

## When something goes wrong

| The run says | Do |
|---|---|
| Skipped | Set what it names |
| `fresh data: the newest interval is … minutes old` | The server is behind, not the site. Fix that first. To put a site fix up meanwhile, run the workflow by hand and tick "The data is known to be old" |
| `the site may not read this file (no CORS header)` | Step 4 has not reached storage. Run `infrastructure` from `main` |
| `Authentication error` | The key expired. Make a new one and replace the secret |

To stop deploys, set `SITE_DEPLOY` to `off`.
