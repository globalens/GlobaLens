# A page for each pull request

Each pull request that touches the site gets a page at `https://globalens-pr-<number>.<your name>.workers.dev`, linked from the pull request. It shows an invented day, says so with "Saved day, not live", and is deleted when the pull request closes. Why it works this way: [ADR-0038](../adr/0038-production-through-ci.md).

**Cost: $0,** with no card. It does not need storage, so it can be the first thing you switch on.

## Once (the owner)

1. **Choose the address.** Cloudflare, Workers & Pages. The first visit asks for a `workers.dev` subdomain. Skip this if there is one.
2. **Make a key.** My Profile, API Tokens, Create Custom Token: Account · Workers Scripts · **Edit**, your one account, 90 days.
3. **Make the environment.** Settings, Environments, New environment, `site-preview`, with the secret `CLOUDFLARE_PR_PREVIEW_TOKEN`. No reviewers, no branch restriction: a pull request has to reach it.
4. **Set three repository variables:** `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKERS_SUBDOMAIN` and `SITE_PREVIEWS` = `on`.

## What to know

- **Forks and bots get no page.** Their code would come near a key that can change the site.
- **Add yourself as a required reviewer** on `site-preview` if anyone else gets write access here. Somebody who can push a branch can change this workflow in it.
- The map uses OpenFreeMap's tiles, since the preview carries no map of its own. The page uses the Worker of `main`, so a change to `apps/web/free-preview/worker.ts` shows only after it is merged.
- The free plan holds 100 Workers. A page left behind by a failed run can be deleted in Workers & Pages.
- Pages share the free 100,000 Worker requests a day with the free preview.

To stop them, set `SITE_PREVIEWS` to `off`.
