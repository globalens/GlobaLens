# Put the free preview up, change it, take it down

The free preview is one saved day of news at `https://globalens-preview.<your name>.workers.dev`. It needs no card and no server. Why it works this way: [ADR-0037](../adr/0037-free-preview.md).

Everything here costs $0. Only the owner can do these steps. Nothing is public until step 7.

## Once, before the first time

1. **Choose the address.** Cloudflare dashboard, Workers & Pages. The first visit asks for a `workers.dev` subdomain. Pick the name people will see; the planned site will use it too. Choose the Free plan if it asks.

2. **Make a private repository for the saved day.** GitHub, New repository, owner `globalens`, name `editions`, **Private**. It holds the packed day and nothing else.

3. **Make two keys.** Each does one job.

   | Key | Where | Permission | Expires |
   |---|---|---|---|
   | Cloudflare | My Profile, API Tokens, Create Token, Create Custom Token | Account · Workers Scripts · Edit, for your one account. Nothing else | 90 days |
   | GitHub | Settings, Developer settings, Fine-grained tokens. Resource owner `globalens` | Only the repository `editions`. Contents: Read-only | 90 days |

   The Cloudflare key can change any Worker in the account, because Cloudflare has no narrower permission for a Worker's code. It cannot touch storage, billing or DNS.

4. **Make the protected environment.** In this repository: Settings, Environments, New environment, `free-preview`.
   - Required reviewers: yourself. Leave "Prevent self-review" off, or you cannot approve your own run.
   - Deployment branches: Selected branches, `main`.
   - Environment secrets: `CLOUDFLARE_PREVIEW_TOKEN` (the Cloudflare key) and `PREVIEW_EDITION_TOKEN` (the GitHub key).

   Make this environment before step 5. GitHub creates a missing environment without protection the first time a run names it.

5. **Set four repository variables.** Settings, Secrets and variables, Actions, Variables.

   | Variable | Value |
   |---|---|
   | `CLOUDFLARE_ACCOUNT_ID` | Workers & Pages, right-hand column |
   | `CLOUDFLARE_WORKERS_SUBDOMAIN` | the name from step 1, without `.workers.dev` |
   | `PREVIEW_EDITION_REPO` | `globalens/editions` |
   | `FREE_PREVIEW` | `on` |

## Put a day up

6. **Pack the day, and approve it.** On the machine that has the saved edition:

   ```bash
   mise exec -- uv run python -m apps.jobs.reader.edition EDITION MAPS day-2026-11-10.tar.gz --day 2026-11-10
   ```

   `EDITION` is the folder with `now.json` and `live/`; `MAPS` is the folder with `basemap/` and `geo/`. It prints a receipt with counts and a hash, and no headline. Upload the file:

   ```bash
   gh release create day-2026-11-10 day-2026-11-10.tar.gz --repo globalens/editions --title "10 November 2026" --notes "Saved day for the free preview"
   ```

   Copy the receipt's `day`, `sha256`, `bytes`, `headlines`, `outlets` and `english_lines` into `apps/web/free-preview/edition.json` in a pull request. **Merging it is your approval to show that day's headlines**, each with its outlet and a link, as ADR-0037 describes.

7. **Start it.** Actions, `free-preview`, Run workflow, branch `main`, action `publish`. Approve the run when it asks. It builds the site, puts the day up and checks the address from outside. If a check fails it takes the preview down again and says which one.

If anything is missing, the run says so in a notice, does nothing, and passes.

## When an outlet asks to be left out

The plan promises 72 hours. Take the preview down first (below) if you cannot do this at once.

1. Add the outlet to a text file, one host a line, and pack again with `--drop-outlets FILE`. Its subdomains go too. The file stays on your machine: do not commit it, since it says who objected.
2. Upload the new pack to the same release with `gh release upload day-2026-11-10 day-2026-11-10.tar.gz --repo globalens/editions --clobber`.
3. Merge the new `sha256`, `bytes` and counts, and run the workflow again.

The headlines, links and the outlet's name leave the files. Its dots stay on the map, without text.

## Take it down

Actions, `free-preview`, Run workflow, action `take down`, and approve. It deletes the Worker with every file in it, then checks that the address has stopped answering. By hand: Cloudflare, Workers & Pages, `globalens-preview`, Settings, Delete.

To stop anyone putting it back up, set `FREE_PREVIEW` to `off`.

## What to expect

- Pages and search are free without limit. Reads of the map and of the day's live files share 100,000 a day. Past that, the map changes to OpenFreeMap's tiles and headlines say they could not load, until midnight UTC. There is no bill.
- The `/stats` and `/cost` pages say their data could not be loaded: a saved day has no running system behind it.
- The keys expire. A run then fails at "Publish" or "Fetch the approved day". Make a new key and replace the secret.
