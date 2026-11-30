# ADR-0028. Public cost evidence for First Light

Proposed · 30 November 2026 · Phase 1 task 19

## Decision

Publish a small, versioned projection of project-only monthly evidence. The daily report builder takes a private month-to-date snapshot and the project’s dated one-off ledger. The two public views read the same artifact from the existing data origin. The static export contains no provider snapshot or illustrative cost. A missing bill, a confirmed zero and a one-off charge have distinct representations.

## Prior and alternatives

The plan requires actual spend as well as an early warning on R2 usage. Multiplying a bucket's latest size or operation count by a list price would be especially misleading while the project is within a free allowance. Cloudflare reports Standard storage in GB-month, computed from daily peaks, and rounds up billable units. Its GraphQL analytics describe activity, while its billable usage service reports metered costs for covered subscriptions. These data sources answer different questions. The billing endpoint is Alpha and an account may contain multiple projects. Entitlement, service mapping, account scope and coverage must be verified before an automated provider adapter supplies monetary totals. An account-wide sum is unsuitable for a shared account. A private, project-scoped receipt or provider export can supply the same aggregate without an account-wide billing credential on the node. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [R2 analytics](https://developers.cloudflare.com/r2/platform/metrics-analytics/) · [Billable Usage](https://developers.cloudflare.com/billing/manage/billable-usage/) · [Account coverage](https://developers.cloudflare.com/api/resources/billing/subresources/usage/methods/get_account_usage_info_v1/)

## Evidence contract

Run `python -m apps.jobs.cost.report --evidence /private/input.json --ledger metrics/one-offs.json --output /private/cdn/cost.json` from the checkout. With no evidence argument the current month's recurring charges and usage are all pending. A supplied unreadable or invalid input fails the job and preserves the previous artifact. The UTC report day defaults to today. Tests may set `--day YYYY-MM-DD`.

- `through` is the inclusive UTC date through which all supplied values are evidenced. Use the earliest common complete cutoff or omit a line. The report never carries values from a previous month into the new one. Only USD evidence is supported.
- `charges_cents` has net USD cents for `node`, `domain` and `r2`. Aggregate fixed project charges actually incurred in the calendar month and project-specific rated R2 costs through the cutoff. Include applicable taxes and credits. A confirmed unpurchased service can contribute zero. Missing evidence is null. Annual purchases are recorded in their charge month. A provider billing cycle spanning two calendar months needs dated line items to assign charges.
- `usage` accepts month-to-date Standard `class_a` and `class_b` request counts and `storage_milli_gb_month` in thousandths of a GB-month. Use comparable provider-period usage with verified project scope. Monthly free-tier thresholds are reference amounts. A shared account or an offset billing period requires an account-level alert separately. A snapshot of occupied bytes cannot supply the storage field. Currency amounts are independent of these quantities.
- `metrics/one-offs.json` records approved incurred expenses as UTC dates, fixed categories and signed cents. Each entry represents a distinct charge, excluded from the recurring lines. Empty means no recorded entries. Keep invoices, names and references private.
- Public output contains only dates, known line identifiers, counts and amounts. Errors disclose no raw input. The UI labels partial totals and the date of the evidence. A missing or unrecognized public document yields an unavailable state with retry.

## Verification and rollout

Synthetic provider evidence and a synthetic one-off ledger pass through the real command and preview origin into both routes in the browser suite. The corpus checks month rollover, untrusted extra fields, refunds, missing values, measured zero and the quota thresholds. There is no new runtime dependency. Provider collection, the guarded daily timer, its scoped CDN write and alerts, and the first hosted reconciliation remain separate acceptance steps. Reverting the reader and disabling the timer restores the previous site without changing a bill or quota.
