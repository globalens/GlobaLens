# A page for each pull request

Each pull request that touches the site gets a page at `https://globalens-pr-<number>.<your name>.workers.dev`, linked from the pull request. It shows an invented day, says so with "Saved day, not live", and is deleted when the pull request closes. Why it works this way: [ADR-0038](../adr/0038-production-through-ci.md).

**Cost: $0,** with no card. It does not need storage, so it can be the first thing you switch on.

## Once (the owner)

1. **Choose the address.** Cloudflare, Workers & Pages. The first visit asks for a `workers.dev` subdomain. Skip this if there is one.
2. **Make a key.** My Profile, API Tokens, Create Custom Token: Account · Workers Scripts · **Edit**, your one account, 90 days.
3. **Make the environment.** Settings, Environments, New environment, `site-preview`.
   - Required reviewers: **yourself**. Leave "Prevent self-review" off. The workflow does nothing without this.
   - No branch restriction: a pull request has to reach it.
   - Secret: `CLOUDFLARE_PR_PREVIEW_TOKEN`.
4. **Set three repository variables:** `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKERS_SUBDOMAIN` and `SITE_PREVIEWS` = `on`.

## Each time

A pull request's page waits for your approval, and so does deleting it when the pull request closes. **Before you approve, look at what the pull request changes under `.github/`.** The key can change the live site, and a branch can change the workflow that uses it, so your approval is what protects it.

## What to know

- **Forks and bots get no page.** Their code would come near a key that can change the site.
- **For pages without the click,** put them in a second, free Cloudflare account that holds nothing else. Its key could not touch the site. The workflow would need a second account ID and a small change.
- The map uses OpenFreeMap's tiles, since the preview carries no map of its own. So country shading is missing, and the browser's console shows two failed map requests. Both are expected here. The page uses the Worker of `main`, so a change to `apps/web/free-preview/worker.ts` shows only after it is merged.
- The free plan holds 100 Workers. A page left behind by a failed run can be deleted in Workers & Pages.
- Pages share the free 100,000 Worker requests a day with the free preview.

To stop them, set `SITE_PREVIEWS` to `off`.
