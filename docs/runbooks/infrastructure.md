# Switch on storage, and change it through pull requests

After this, a merged change under `infra/` is applied by GitHub Actions. How and why: [ADR-0038](../adr/0038-production-through-ci.md). Only the owner can do these steps, in this order.

Do [step 1 of the list](README.md#step-1-only-you-can-change-main) first, the rule on `main`.

**Cost: cents a month at first, and Cloudflare asks for a card.** R2 gives 10 GB of storage, 1 million writes and 10 million reads a month at no charge, and bills the card beyond that. One GB more costs $0.015 a month, and $0.0185 from 1 January 2027 (15 March 2027 for accounts that already pay for R2). What that means for GlobaLens (research: the plan's size estimates, at the 2027 price):

| | Stored | A month |
|---|---|---|
| The first weeks: one week of GDELT's files, about 9.6 GB, and the rest beside them | A little over 10 GB | A few cents |
| After six months | About 77 GB | About $1.25 |
| After a year | About 143 GB | About $2.50 |

Cloudflare has no setting that stops storage at an amount. Step 1 sets a warning. Everything else here is free.

## Once

1. **Switch on R2, and set a warning.** Cloudflare dashboard, R2 Object Storage, and complete the checkout. Then Manage Account, Billing, Billable Usage, **Create budget alert**: any name, $2, your address. It sends one email in a billing month when the whole account passes that amount, and it stops nothing.

   Cloudflare offers this alert to "Pay-as-you-go" accounts, and does not say whether a free plan with R2 is one. If the button is not there, look at the same page once a month instead. (Its other notice, "Usage Based Billing", needs a paid plan.)

2. **Make the state bucket.** Follow [infra/live/bootstrap/README.md](../../infra/live/bootstrap/README.md) from "Escrow" to "The bootstrap", on your own machine. It is the one change that cannot go through CI, because it makes the place CI keeps its records. Its last plan must say "No changes".

3. **Make two pairs of keys.** One pair can only look, the other can change things.

   | | Cloudflare API token (My Profile, API Tokens, Custom Token) | R2 token (R2, Manage API tokens) |
   |---|---|---|
   | **Plan** | Account · Workers R2 Storage · **Read**, your one account, 90 days | **Object Read only**, bucket `globalens-tofu-state` alone, 90 days |
   | **Apply** | Account · Workers R2 Storage · **Edit**, your one account, 90 days | **Object Read & Write**, bucket `globalens-tofu-state` alone, 90 days |

4. **Make two environments.** In this repository: Settings, Environments.

   | | `infrastructure-plan` | `production` |
   |---|---|---|
   | Required reviewers | **You.** A pull request's own files are used beside these keys, so you look first. The workflow makes no plan without this | None: merging is the approval. Add yourself if you want a second look at each stack |
   | Deployment branches and tags | No restriction | Selected branches and tags: `main` only. The workflow applies nothing without this |
   | `INFRA_CLOUDFLARE_TOKEN` | the Plan token | the Apply token |
   | `INFRA_STATE_KEY_ID`, `INFRA_STATE_KEY_SECRET` | the Plan R2 token's two halves | the Apply R2 token's two halves |
   | `INFRA_STATE_PASSPHRASE` | the passphrase from step 2 | the same |

   Make both before step 5. GitHub creates a missing environment without protection the first time a run names it.

5. **Set two repository variables.** Settings, Secrets and variables, Actions, Variables: `CLOUDFLARE_ACCOUNT_ID` (Workers & Pages, right-hand column) and `INFRASTRUCTURE` = `on`. The account ID is not a secret, and it will show in the public logs.

6. **Make the buckets.** Actions, `infrastructure`, Run workflow, branch `main`. The first run creates the five buckets of [infra/live/storage](../../infra/live/storage/README.md) and switches on the public address of `globalens-cdn`. **Nothing asks again after you press Run.** Read what it did in the run's summary, and note `cdn_r2_dev_domain`: the site needs it.

## Every change after that

1. Open the pull request. The run waits for you: read what it changes under `.github/` and `infra/`, and in `mise.toml` and `mise.lock`, then approve. (Its tools come from `main` whatever it says, but a change to those files in a storage pull request is still a question to ask.) The plan of every stack appears in the run's summary.
2. Read the plan. Merge if it says what you want.
3. The merge applies it, one stack after another. The run's summary says what was done.

## When something goes wrong

| The run says | What it means | Do |
|---|---|---|
| Skipped | The rule on `main`, an environment or a variable is missing, or the pull request is from a fork | Nothing, or set what it names |
| `cut short` | The plan is too long to show, so it cannot be approved | Split the change into smaller pull requests |
| `infra/policy refuses the plan` | The change would destroy something, or remove a guard | Change the pull request. Storage is never destroyed from here |
| `no longer the one that was shown` | Something changed between the plan and the apply. Nothing was done | Run the workflow again from `main` |
| A stack failed | The stacks after it were not touched. Part of the failed one may be done | Fix it in a new pull request, or run again. Each run looks at what really exists |
| `Error acquiring the state lock` | An earlier run stopped half way and left its lock | Check that no run is in progress. Delete `<stack>/terraform.tfstate.tflock` in the state bucket, then run again |

To stop every change at once, set `INFRASTRUCTURE` to `off`.
