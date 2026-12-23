# Put the free preview up, change it, take it down

The free preview is one saved day of news at `https://globalens-preview.<your name>.workers.dev`. It needs no server. Why it works this way: [ADR-0037](../adr/0037-free-preview.md).

**Cost: $0, with no card.** Only the owner can do these steps. Nothing is public until step 6.

## The first time

Do [steps 1 and 2 of the list](README.md#step-1-only-you-can-change-main) first: the rule on `main`, the address and the key.

1. **Make a private repository for the saved day.** GitHub, New repository, owner `globalens`, name `editions`, **Private**, and tick **Add a README file**: a release needs a first commit. It holds packed days and nothing else.

2. **Make a key that can read it.** GitHub, your own Settings, Developer settings, Personal access tokens, Fine-grained tokens. Resource owner `globalens`, only the repository `editions`, Contents: **Read-only**, 90 days.

3. **Make the protected environment.** In this repository: Settings, Environments, New environment, `free-preview`.
   - Required reviewers: yourself. Leave "Prevent self-review" off, or you cannot approve your own run.
   - Deployment branches and tags: Selected branches and tags, and add `main`.
   - Environment secrets: `CLOUDFLARE_WORKERS_TOKEN` (step 2 of the list) and `PREVIEW_EDITION_TOKEN` (the key you just made).

4. **Set two repository variables.** Settings, Secrets and variables, Actions, Variables: `PREVIEW_EDITION_REPO` = `globalens/editions`, and `FREE_PREVIEW` = `on`.

5. **Upload the packed day, and merge its pull request.** The first day, 10 November 2026, is packed and checked. You are given the file and a pull request that names it. In the folder that holds the file:

   ```bash
   gh release create day-2026-11-10 day-2026-11-10.tar.gz --repo globalens/editions --title "10 November 2026" --notes "Saved day for the free preview"
   ```

   **Merging the pull request approves two things:** showing that day's headlines, each with its outlet and a link, as ADR-0037 describes; and the public form that lets an outlet ask to be left out, with an answer within 72 hours.

6. **Start it.** Actions, `free-preview`, Run workflow, branch `main`, action `publish`. Approve the run when it asks. It builds the site, puts the day up and checks the address from outside. If a check fails it takes the preview down again and says which one.

If anything is missing, the run says so in a notice, does nothing, and passes.

## When an outlet asks to be left out

Requests arrive as public issues, through the form that `/attributions` links to. The page promises 72 hours. Take the preview down first (below) if you cannot do this at once.

1. Look at the proof in the request. Then add the outlet to a text file outside this repository, one host a line. Its subdomains go too. The file stays on your machine.
2. Pack the day again with that file (next section, `--drop-outlets`). It prints how many headlines each listed outlet had, and stops if a name matches none: that is a misspelling, or an outlet that is not in this day.
3. Upload it over the old one:

   ```bash
   gh release upload day-2026-11-10 day-2026-11-10.tar.gz --repo globalens/editions --clobber
   ```

4. Merge the new `sha256`, `bytes` and counts in `apps/web/free-preview/edition.json`, and **start a new run.** "Re-run" on an old one is refused, because it would bring the outlet back.
5. Answer the issue, and close it.

The headlines, links and the outlet's name leave the files. Its dots stay on the map, without text.

## Pack a day

On the machine that has the saved edition. **Write the pack outside this repository:** it holds real headlines, and this repository is public.

```bash
mkdir -p ~/globalens-days && mise exec -- uv run python -m apps.jobs.reader.edition EDITION MAPS ~/globalens-days/day-2026-11-10.tar.gz --day 2026-11-10
```

`EDITION` is the folder with `now.json` and `live/`; `MAPS` is the folder with `basemap/` and `geo/`. Add `--drop-outlets FILE` to leave outlets out. It prints a receipt with counts and a hash, and no headline. Copy its `day`, `sha256`, `bytes`, `headlines`, `outlets` and `english_lines` into `apps/web/free-preview/edition.json` in a pull request.

**If only the word rules of the search changed since the day went online,** raise `VERSION` in `apps/jobs/reader/search.py` first, and the number that `apps/web/src/reader/search-index.ts` accepts. Browsers keep the search files for a year, and their folder is named after that number and the day's manifest, so a visitor who comes back would keep the old ones.

## Take it down

Actions, `free-preview`, Run workflow, branch `main`, action `take down`, and approve. It works with the switch on or off, and it is green only when the address answers "nothing here". **Red means that the headlines may still be public.** Then do it by hand: Cloudflare, Workers & Pages, `globalens-preview`, Settings, Delete.

To stop anyone putting it back up, also set `FREE_PREVIEW` to `off`. The switch alone takes nothing down.

## What to expect

- Pages, search, the map and whole headline files are static, and static files are free without limit. Only a piece of a long headline file counts against 100,000 reads a day. An opening takes none, and neither does a walk with two searches and a jump to a headline's place (research, one walk each at phone and desktop size on 23 December, before the change went online).
- Past the limit, the headlines that need a piece of a file stop and the page says the news is back after midnight UTC. Everything else goes on. There is no bill.
- Should the map's own files fail to load, the map changes to OpenFreeMap's tiles.
- For a day or so after the first update with this change, pages that were already open still read the old way, and those reads count.
- `/stats` and `/cost` say that a saved day has no live figures.
- The keys expire. A run then fails at "Publish" or "Fetch the approved day". Make a new key and replace the secret.
