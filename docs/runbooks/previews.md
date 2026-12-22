# A page for each pull request

Each pull request that touches the site gets a page at `https://globalens-pr-<number>.<your name>.workers.dev`. It shows an invented day and says so with "Saved day, not live". It is deleted when the pull request closes, or by the next morning. Why it works this way: [ADR-0038](../adr/0038-production-through-ci.md).

**Cost: $0,** with no card. It needs no storage, and nobody has to approve each page.

## Once (the owner)

Do [steps 1 and 2 of the list](README.md#step-1-only-you-can-change-main) first: the rule on `main`, the address and the key. These pages trust `main`, so the rule matters here.

1. **Make the environment.** Settings, Environments, New environment, `site-preview`.
   - Deployment branches and tags: Selected branches and tags, and add `main` alone. The workflow does nothing without this.
   - Required reviewers: none.
   - Secret: `CLOUDFLARE_WORKERS_TOKEN` (step 2 of the list).
2. **Set the repository variable** `SITE_PREVIEWS` = `on`.

## How it runs

`site-preview` builds the pull request's page with no key. When it has passed, `site-preview-publish` puts the finished files up. GitHub always runs that one from `main`, and no other branch can reach its key.

The link is not posted on the pull request. Its address follows from the number, and it stands in the summary of the `site-preview-publish` run.

## What to know

- **Forks and bots get no page.**
- The map uses OpenFreeMap's tiles, since the page carries no map of its own. So country shading is missing, and the browser's console shows two failed map requests. Both are expected here. The page uses the Worker of `main`, so a change to `apps/web/free-preview/worker.ts` shows only after it is merged.
- GitHub starts nothing when a pull request with a conflict closes. Its page goes in the daily clean-up, at 04:17 UTC. GitHub pauses scheduled runs after 60 days without activity in the repository.
- The free plan holds 100 Workers, and the pages share the free 100,000 Worker requests a day with the free preview.

To stop them, set `SITE_PREVIEWS` to `off`. That stops the clean-up too, so delete the pages that are left in Cloudflare, Workers & Pages.
