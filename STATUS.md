# GlobaLens: status and plan

This is the source of truth for where the project stands and what comes next, for every agent and every person working on it.

- The rules are in [`AGENTS.md`](AGENTS.md).
- Read this file first, and update it at the end of every session (see "Keeping this file true").

Last updated: 30 November 2026.

## Evening decisions

**30 November 2026.** Agents may push branches and open PRs. The owner alone merges, approves spending, paid services and production changes, and authorizes publication beyond PRs. [Authority decision](https://github.com/globalens/GlobaLens/pull/73)

| When | Owner decision | Recommendation and what it unlocks |
|---|---|---|
| Tonight | Review [#31](https://github.com/globalens/GlobaLens/pull/31) and its [original CI diff](https://github.com/globalens/GlobaLens/pull/14/files). | **Create a merge commit**. Disable the Claude review workflow before marking ready, or authorize its subscription use. Require `ci-ok` and CodeQL High, then enable the merge queue and Renovate. [Checks](https://github.com/globalens/GlobaLens/actions/runs/46491684762) |
| Tonight | Name an owned or borrowed Galaxy A5x-class Android and decide [the C4 amendment](https://github.com/globalens/GlobaLens/pull/71) and remaining P1 design sign-off. | Two cameras lacked controls. Approve 50 distinct probes per camera and record the phone prediction before remeasurement. This gates renderer selection. |
| Kernel review | Review [fencing](https://github.com/globalens/GlobaLens/pull/16), [pointer order](https://github.com/globalens/GlobaLens/pull/49), [late arrivals](https://github.com/globalens/GlobaLens/pull/64) and [Lens math](https://github.com/globalens/GlobaLens/pull/33) line by line. | Required for P1. Approve [source-row identity](https://github.com/globalens/GlobaLens/pull/32) before P2. |
| Before hosting | Approve R2 metering, protected CI, key escrow, US West VPS-1 and free Healthchecks. Name the CDN credential custodian. | Confirm VPS availability and $5.35/month before tax. Start the seven-day soak with one worker and swap. Estimated total $6–7/month, ceiling $20. [R2](https://developers.cloudflare.com/r2/pricing/) · [OVH](https://api.us.ovhcloud.com/v1/order/catalog/public/vps?ovhSubsidiary=US) · [Healthchecks](https://healthchecks.io/pricing/) |
| Map publication | Approve [scheduled map artifacts](https://github.com/globalens/GlobaLens/pull/30) if wanted. | Land the reader first. Scheduled or manual builds retain files on GitHub for one day. |
| Release | Review polish, explain the kernel and approve the tag and announcement. | Wait for [P1 §11](docs/design/p1.md#11-definition-of-done) and the release checklist. |

## The project in brief

GlobaLens is a live globe of the world's news by place, language and time, built on GDELT. You rotate the globe under the Lens and read the real headlines there, in their original languages. Later phases add Exposure (attention measured against severity, per language) and evaluated multilingual stories. It runs CDN-first, on $20 a month at most, with open infrastructure as code.

- **The plan of record** is [`docs/3.0/master-plan.md`](docs/3.0/master-plan.md), revision 9. Its §0 is the one-screen summary.
- **Each phase has a design note**, `docs/design/pN.md`, which the owner approves before any code is written. Phase 1's is [`docs/design/p1.md`](docs/design/p1.md):
  - §9 lists the tasks;
  - §12 says what can start now and what waits;
  - §13 holds the owner's questions.
- **Decisions** are recorded as ADRs in [`docs/adr/`](docs/adr/).

## Where things stand

We are in **Phase 1 of 10, First Light**: a walking skeleton on real data.

### On `main`

| Task | What it is |
|---|---|
| 1 | The render spike's pre-registration (`lab/p1-render/prereg.md`) |
| 2, desktop half | The render spike on the desktop ([`docs/bakeoffs/p1-render.md`](docs/bakeoffs/p1-render.md)). Two desktop C4 controls need remeasurement. The phone half waits for a reference phone (Q2). |
| 3 | The 2025 prototype is tagged `v1-hackathon` and removed from `main`. Its retro is [`docs/retro/v1.md`](docs/retro/v1.md). |
| 4 | The monorepo skeleton |
| 8 | `db/migrations/0001_ingest.sql` |
| 9 | `packages/gdelt` |
| 10 | The poller and the fenced ledger (a depth kernel) |

### Open pull requests

GitHub snapshot on 30 November. The basemap build on #30 and `ci-ok` on #31 passed on GitHub. Run the shared checks on each integrated head once CI lands on main. #26 holds this status update.

| PR | Task | Current evidence |
|---|---|---|
| [#14](https://github.com/globalens/GlobaLens/pull/14) | 5, CI | `ci-ok` passed. Its dependencies are the affected checks, full tests, zizmor and OSV. Claude review runs independently and failed on #14. [#31](https://github.com/globalens/GlobaLens/pull/31) updates the lint dependencies and removes the minimatch exception. |
| [#16](https://github.com/globalens/GlobaLens/pull/16) | 11, data plane | [#62](https://github.com/globalens/GlobaLens/pull/62) resolves its conflict with main and retains its publisher rule in the shared agent agreement. Late streams exceeded the planned write ceilings and some hourly title objects exceed one Lens read allowance. [#27](https://github.com/globalens/GlobaLens/pull/27) resumes oversized title objects. [#37](https://github.com/globalens/GlobaLens/pull/37) loads point and area shards within the tested mobile budgets. [#49](https://github.com/globalens/GlobaLens/pull/49) prevents a delayed write from rewinding the public pointer. [#52](https://github.com/globalens/GlobaLens/pull/52) verifies that protocol in the signed node and capacity fixtures. [#64](https://github.com/globalens/GlobaLens/pull/64) brings split arrivals and missed compactions inside the tested local byte and write ceilings. Hosted delivery and billing remain open. |
| [#19](https://github.com/globalens/GlobaLens/pull/19) | 6, storage | Includes the protected buckets and source/plan policies. Its runbook defers the private exports bucket to P2, but the P1 rebuild needs a private backup destination. [#29](https://github.com/globalens/GlobaLens/pull/29) defines it and passes local validation. |
| [#21](https://github.com/globalens/GlobaLens/pull/21) | 7, paid node | [#38](https://github.com/globalens/GlobaLens/pull/38) adds bucket-scoped R2 clients. A disposable database and loopback S3 server exercised both feeds from raw object to published pointer. [#40](https://github.com/globalens/GlobaLens/pull/40) measures the poller, workers and actual publisher together on local arm64, plus the SDK's startup overhead separately. [#45](https://github.com/globalens/GlobaLens/pull/45) wires the guarded publisher and role-specific credentials in the normal node entrypoints. [#44](https://github.com/globalens/GlobaLens/pull/44) rehearses a fresh ledger restore. [#46](https://github.com/globalens/GlobaLens/pull/46) measures signed transfers cold and after restart. [#47](https://github.com/globalens/GlobaLens/pull/47) rehearses the OVH request and its task receipt offline. [#50](https://github.com/globalens/GlobaLens/pull/50) rereads the stored private archive, runs a fresh restore, and rechecks the origin before issuing a checkpoint receipt. The protected workflow, in-place reinstall and hosted acceptance remain open. |
| [#22](https://github.com/globalens/GlobaLens/pull/22) | 12–14, shell and reader | [#28](https://github.com/globalens/GlobaLens/pull/28) handles stalled refresh and invalid timestamps. [#34](https://github.com/globalens/GlobaLens/pull/34) fixes an intermittent CSP browser test. [#35](https://github.com/globalens/GlobaLens/pull/35) serves real HTTP ranges in local preview. [#36](https://github.com/globalens/GlobaLens/pull/36) decodes point and area columns in the browser. [#39](https://github.com/globalens/GlobaLens/pull/39) connects the actual globe to the city Lens and expandable area headlines. [#42](https://github.com/globalens/GlobaLens/pull/42) adds freshness, language controls and shared views. [#43](https://github.com/globalens/GlobaLens/pull/43) adds bounded title reuse, settled-list motion and unknown-language isolation. The sparse first-page regression passes at `ca982ca`. A real replay retained the Kyiv camera and returned the selected original languages without refetching points. [#48](https://github.com/globalens/GlobaLens/pull/48) adds the public source inventory and privacy data map. [#51](https://github.com/globalens/GlobaLens/pull/51) measures the complete reader on the M3 Pro and a throttled phone viewport. [#54](https://github.com/globalens/GlobaLens/pull/54) begins fetching the selected SVG before the stylesheet finishes. [#53](https://github.com/globalens/GlobaLens/pull/53) serves the same dated cost report on the cost and stats pages. Review feature-only comparison branches as their prerequisites land. |
| [#32](https://github.com/globalens/GlobaLens/pull/32) | Plan revision 10 | The private fixture week confirms that multiple distinct articles can share an upstream record ID. The proposed key preserves the source occurrence through ingestion, joins and evaluation. A PostgreSQL replay checked retry and stream isolation. |
| [#33](https://github.com/globalens/GlobaLens/pull/33) | 14, Lens kernel | Spherical membership verified against independent distance calculations at poles, the date line and ordinary positions. The kernel and walkthrough await owner review. |

### ADR numbers already claimed

| Number | Claimed by |
|---|---|
| 0011 | #14 |
| 0012 | #16 |
| 0003, 0013 | #19 |
| 0014, 0015 | #21 |
| 0006, 0016 to 0020 | #22 |
| 0021 | #23 (task 18) |

0022 is on #36 for browser Arrow decoding, 0023 is on #39 for the globe runtime and 0024 is on #38 for the R2 worker client. 0025 is on #45 for first publication on the paid node. 0026 is on #44 for the private sequence-preserving checkpoint. 0027 is on #47 for the OVH rebuild contract. 0028 is on #53 for public cost evidence. 0029 is on [#65](https://github.com/globalens/GlobaLens/pull/65) for the source and image identity of a proposed release. 0030 is on [#70](https://github.com/globalens/GlobaLens/pull/70) for the native static-asset release check. 0031 is on [#69](https://github.com/globalens/GlobaLens/pull/69) for parsing inline scripts in the static export.

### Draft pull requests

This is unfinished work, pushed so that any agent can continue it.

- **[#23](https://github.com/globalens/GlobaLens/pull/23), basemap.** [#30](https://github.com/globalens/GlobaLens/pull/30) completes the local build, verified pins, geometry aliases and provenance. Both archive builds matched. Chromium exercised the zoom seam and single-source fallbacks. The hosted build passed. Merge the child before the draft parent after reviewing the pins and ADR-0021. Add `basemap.yml` to #14’s workflow inventory when integrating. The reviewed archives are also preserved in the project’s private local fixture cache. The integrated globe renders the pinned map. [#60](https://github.com/globalens/GlobaLens/pull/60) tests cross-origin PMTiles and title ranges. Actual R2 delivery remains open.
- **[#24](https://github.com/globalens/GlobaLens/pull/24), uv's rolling `exclude-newer`.** It lets Renovate's PyPI updates lock, and touches ADR-0001, ADR-0008, `pyproject.toml` and `uv.lock`. It waits for #14. Then it needs a rebase and the two small edits listed in its description.

### Phase 1 acceptance

The public reader candidate is [#77](https://github.com/globalens/GlobaLens/pull/77) at `ad8382d`, stacked on the static shell in [#69](https://github.com/globalens/GlobaLens/pull/69). GitHub passed both native architecture suites, the basemap build and CodeQL on this head. [CI](https://github.com/globalens/GlobaLens/actions/runs/46553475372) · [Basemap](https://github.com/globalens/GlobaLens/actions/runs/46553475205) · [CodeQL](https://github.com/globalens/GlobaLens/runs/142322922977)

The lead opened the frozen Kyiv view on desktop and phone-sized Chrome. Both loaded 50 original links with explicit language markup. At 390 × 844 the stale-feed notice fills the initial compact drawer. Opening the drawer reveals the cached headlines. A follow-up is testing whether the first original and the freshness warning can both be seen at this detent.

At main commit `4c8bb30`, the uncached `mise run check` passed with the private fixture week enabled. The full `mise run test` passed, including both the migration and worker crash-history suites on disposable PostgreSQL 18. The desktop summary was recalculated from its saved run files. A local Chromium decode of the publisher's compressed Arrow streams matched PyArrow for points, areas and titles. #27's full database suite also passed. #35's preview served exact slices of a real PMTiles archive and a country title object. Local replay of the point-window loader stayed within the mobile point and increment budgets across two complete days. Historical pointers for those incremental passes were reconstructed from the preserved manifests. The final pointers came from the publisher. Hosted delivery and mobile interaction still need measurement.

Use [the six P1 gates and close checklist](docs/design/p1.md#11-definition-of-done). Each gate is open.

| Gate | Evidence still needed |
|---|---|
| Both streams | Public seven-day freshness results for each stream. A local replay or short live sample exercises the producer only. |
| CI and rebuild | The local primary published both streams through signed TLS and advanced after restart. A separate restore preserved all four tables and resumed above a burned sequence. Required `ci-ok`, protected production history and an actual in-place rebuild from private exports remain open. |
| Static site, basemap and cost | The cost producer and both public views passed local tests with a synthetic bill. The guarded daily reporting entrypoint passed a signed local rehearsal. Hosted export, a real project-only bill, activated scheduling, range reads and deployed map fallback remain open. |
| First paint and bytes | #41 measures cold title reads across random places. #51 records repeated cold/warm full-app runs. The latest frozen-data SVG and linked-headline timings are in [#58](https://github.com/globalens/GlobaLens/pull/58). The hardware phone and hosted transfer remain open. |
| Lens | The frozen city and country replays passed locally. The reader passed the keyboard and original-link checks on its current review head. Confirm the first cached headline in the compact stale view and repeat on the landing revision and physical phone. |
| Render decision | The desktop summary reproduces, but the near-side disc control is incomplete in all three C4 runs. The hardware phone, corrected controls, measured mobile runs and ADR-0002 are outstanding. |

In the #39 integration, Chromium rendered the pinned geography and linked city headlines from a frozen feed replay. An independent check opened a city source and a country source, intercepting each navigation before it left the test. The country titles were first requested when the group opened. A large hourly title object resumed on the next explicit read and produced a linked original. The probes checked headline language and text direction. [#41](https://github.com/globalens/GlobaLens/pull/41) records cold-settle byte distributions for random places and observed locations on the frozen mobile point window. Physical-device timing and hosted behavior remain open.

The #45 local gates include a frozen-week repository check and both image architectures. Its isolated Compose network exercises the same production entrypoints against synthetic HTTPS GDELT, private S3 and a public pointer. The suite follows both streams into the ledger, verifies the public manifest digest and observes the ping after commit. The guard refuses a database behind the visible sequence. In #44 two independent restores of the same synthetic archive preserve all four tables; corruption, mismatched pointers and conflicting seeds roll back. The lead reran both restore scenarios against disposable PostgreSQL. The lead also repeated the #46 restart workload with the node images built from the #45 head. Both streams completed across two sealed hours and every referenced output passed its content check. The same RAM caps without swap failed in a transfer replay and in a folder replay on the newer image. The measured difference cannot be attributed to the SDK alone. #47’s offline rebuild model distinguishes a provider task receipt from guest recovery, retains ambiguous requests and requires a fresh, matching publication. The lead reran its unit tests. No provider account or production node was used.

On #43 the lead replayed Kyiv with its stored camera and language. Switching among Ukrainian, all languages, English and Arabic returned the correct language on every settled row. Switching back to All made no new title or index requests. The browser kept its point objects across every switch. #48 builds credits from the PostgreSQL seed’s source registry and explains actual browser requests, including the wide-view basemap fallback. The standard Chrome desktop/phone suite passed; the optional bundled Chromium run exposed a timing race in the older SVG fade simulation. The desktop timing follow-up covers that regression.

The lead independently ran the publisher and checkpoint branches. On #49 the PG18 and signed-origin tests exercised delayed writers, native ETags and precondition failures. On #50 a checkpoint from behind the origin failed restore validation, and a matching checkpoint resumed publication. That original implementation exceeded both write ceilings when splitting streams or recompacting late arrivals. The revised #64 layout is described below.

On #53 the real cost command feeds both static pages through a loopback data origin. A missing R2 bill reports a known subtotal, while a confirmed zero is displayed as zero. The two clean exports matched and desktop and phone-sized Chrome passed the report, retry and accessibility checks. These checks used synthetic provider evidence. The owner bill has not been read. #51 also isolates two earlier browser-test races. Its timing receipts distinguish the M3 Pro, a throttled phone viewport and the outstanding physical Android run.

### Integrating the open branches

The next rehearsal combines the original branches and the follow-ups through [#53](https://github.com/globalens/GlobaLens/pull/53) on the local branch `codex/local-p1-candidate-nov30`, commit `84f18e9`. It preserves both SDK and font dependencies, the updated CI lint dependencies, the complete Lens export map, the distinct benchmark tasks and both sets of root checks. The lead ran the uncached repository gate with the private week, the complete PostgreSQL and Docker suites, the export budgets, and the desktop and phone-viewport Chrome suite. Three browser cases deliberately skip an inapplicable device state. All remaining cases passed. The clean exports had identical scripts, styles, fonts and data. Across repeated builds, the Next.js font marker moved within the head of the globe and not-found HTML. The marker and other tags kept the same values. The same local branch now also includes [#54](https://github.com/globalens/GlobaLens/pull/54) and [#55](https://github.com/globalens/GlobaLens/pull/55) at `ff8898c`. The lead reran the uncached repository checks, complete migration and reporting suite, web export checks and full browser suite on that commit. The throttled first-paint assertion passed on both viewports.

[#55](https://github.com/globalens/GlobaLens/pull/55) computes per-stream figures as the existing read-only PostgreSQL role. Recovery after a polling outage can have a short discovery-to-publication time and still miss the scheduled slot. Both observations appear in the report. Missing grid slots remain in the denominator, and historical publishing passes with missing counters do not contribute a measured zero. [#56](https://github.com/globalens/GlobaLens/pull/56) collects private, bounded estimates of R2 activity separately from provider-rated charges. [#57](https://github.com/globalens/GlobaLens/pull/57) displays the report on the public stats page. On the assembled candidate, the lead inserted distinct synthetic rows into a fresh PostgreSQL database and ran the read-only job. Desktop and phone Chrome received its exact bytes and rendered the correct denominator, latency and publisher activity alongside the separate cost report.

[#58](https://github.com/globalens/GlobaLens/pull/58) generates the public README table from content-addressed ledger rows. The latest receipts distinguish cold SVG paint from the first linked headlines inserted on the desktop and phone viewport. The table includes the over-budget historical write measurement. [#59](https://github.com/globalens/GlobaLens/pull/59) makes the export and browser suite part of the hosted merge gate. Its comparison branch, `codex/p1-web-ci-base` at `c30d0a4`, preserves the integration through #58. The uncached repository gate, web export budgets and full desktop and phone Chrome suite passed locally at `85ebcc8` and `97cca5a`. Hosted Linux CI exposed a loading test that raced its mocked response and missing download hosts for the pinned images. The corrected job got through both architectures’ database suites. The final head `f8496a6` passed the [GitHub gate](https://github.com/globalens/GlobaLens/actions/runs/46483177576), including both complete native Linux suites, export and browser tests, zizmor and OSV. CodeQL also passed. The lead repeated the full private-week repository gate, export checks and serial Chrome suite on that head.

[#60](https://github.com/globalens/GlobaLens/pull/60) derives the public CDN CORS policy from the site's host inventory. The lead reran validation and all five plan-only cases using the pinned provider offline. Production and preview origins await configuration. [#61](https://github.com/globalens/GlobaLens/pull/61) generates daily stats and cost independently and rechecks the primary, role lock and finished publication before a conditional write. The lead reran the report guard, local PostgreSQL and signed HTTPS host-entrypoint tests. Prior cost evidence survived invalid input while stats advanced. The protected credential issuer, service activation and hosted node are outstanding.

[#64](https://github.com/globalens/GlobaLens/pull/64) gives each new publication an immutable title index. Its first prototype missed the update budget after alternating hourly compactions were skipped. The lead independently replayed every pointer from the revised ordinary and outage runs in Chromium using the integrated reader. The newest stamp remained visible at every pointer, and both cold and incremental reads stayed inside their allowances. The focused PostgreSQL tests passed, including rolling upgrade, retained rows, crashes and the negative controls. Recovery from sustained origin failure and actual billed operations remain outside these local measurements.

[#63](https://github.com/globalens/GlobaLens/pull/63) closes a hole in the reproducibility check. The old command accepted edits to rendered text, inline script, CSP and Flight data. In two clean builds the revised command compared every file byte for byte. The exporter puts Next.js’s empty font marker in a consistent position among descriptive head tags. The stricter check rejects the deliberate mutations.

In a frozen-feed check of the normal interactive globe, the lead compared the first page in Kyiv, Cairo, Tokyo, New York, São Paulo, Nairobi, New Delhi and Sydney with independently decoded Arrow rows. Every displayed headline matched an in-radius city occurrence, original language, outlet and event time. The lists were sorted by event time and contained distinct normalized title hashes. All private text stayed in the replay. In Berlin, Madrid and Cairo, the country totals and every displayed original across multiple pages agreed with the independent country and language rows. Each checked source link opened its expected destination in an intercepted navigation. The actual WebGL buffers matched the city positions and languages. Across the full replay, the country-title and city-point identities were disjoint.

The `faa44f7` integration through #64 passed the complete private-week repository gate, PostgreSQL tests and disposable Docker suites. Two clean static exports matched byte for byte. [#65](https://github.com/globalens/GlobaLens/pull/65) ties a proposed release lock to a source commit and four dual-architecture OCI indexes. The lead recomputed the lock from its exact real exports. Missing or damaged layers and inconsistent export roots fail before a proposal is emitted. The newer local `ccc1c1b` includes #65 and the final #59 fixes. It passed the uncached repository gate and complete PostgreSQL and Docker suites, including the release and report fixtures. Authenticated registry publication, production rendering and the in-place drill still require protected CI and owner approval.

The expanded phone drawer previously covered the focusable map key and GDELT credits. [#68](https://github.com/globalens/GlobaLens/pull/68) keeps the credits and collapse control reachable and restores the same camera on return. [#67](https://github.com/globalens/GlobaLens/pull/67) opens the loaded per-outlet counts and earliest times from the copies badge without a fetch. The combined head `2d160d2` passed the uncached repository and export checks and the complete serial Chrome suite. Five cases apply only to the phone viewport. The [durable rebuild receipt](https://github.com/globalens/GlobaLens/pull/66) is also in this integration. The lead reran its competing-runner and response-loss tests. The private reservation grants one submission opportunity to a confirmed creator and sends uncertain outcomes to reconciliation. The lead independently repeated a disposable PostgreSQL replay that exposed a rebuild blocker. After the database dump and its restore check, a normal worker accepted an interval while the public pointer still advertised the previous pass. The private receipt passed and a synthetic submission permit was granted. Restoring the archive lost the interval and reused a publication sequence. The data path must durably prevent further writes before capture and keep them fenced through the rebuild decision. Protected CI, abort recovery and the actual guest restore also remain open.

In [#75](https://github.com/globalens/GlobaLens/pull/75), an archive alone cannot authorize an in-place reinstall. The journal now binds a protected service-wide hold and a separate decision to the exact checkpoint, database cut and public-writer evidence. A separately approved abort competes for the same private decision. The lead reran the original lost-interval case and the journal refused submission. A signed loopback S3 check denied self-approval and a late abort.

[#78](https://github.com/globalens/GlobaLens/pull/78) at `737d840` closes ordinary writer access on the old database and checks for established sessions, clients still starting and prepared transactions. A readonly connection checks that the newest reservation finished with the sequence and manifest currently served by the CDN origin. The lead delayed normal publisher requests on disposable PostgreSQL and signed loopback S3. An earlier writer lost its conditional write to a newer pass. An unfinished newest writer could still update the pointer after disconnecting from PostgreSQL. The candidate rejects that cut. In the end-to-end rehearsal a writer admitted just before closure added an interval. The archive retained it, two fresh restores recovered it, and the recovered publisher advanced the feed while the old source continued to refuse workers. The fixture owned its only publisher. The real account still needs a protected issuer, control over every writer and binding, a verified guest and an approved in-place drill. [R2 conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) · [R2 temporary credentials](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)

The replacement guest also needs the exact archive from the winning operation. The lead ran two independent PostgreSQL clusters with two verified private archives sharing one visible pointer. Both restored and passed the normal publisher guard. The older archive lacked a newly listed interval, while the current one retained it and resumed publication. A fresh guest allowed the tunnel stand-in before restore under the ordinary release lock. The explicit drill lock refused all four attempted services. The reviewed local change selects the archive from the durable winning submission once its matching task has completed. A later losing abort leaves that selection intact. The lead repeated the positive PostgreSQL restore and abort-order checks. The new receiver retained the listed interval while the old database continued to refuse writers. The protected caller still has to authenticate the guest, hold its services throughout restore and reconcile a lost acknowledgement. The change can land after [#65](https://github.com/globalens/GlobaLens/pull/65), [#75](https://github.com/globalens/GlobaLens/pull/75) and [#78](https://github.com/globalens/GlobaLens/pull/78). Ordinary archive validation remains available.

The reader-only rehearsal exposed an upgrade failure. #30 changed four source review dates inside a migration that existing databases had already applied. The strict restore rejected their archives against a fresh installation. [#74](https://github.com/globalens/GlobaLens/pull/74) preserves the original migration and advances the dates in a new one. The lead repeated all 47 PostgreSQL cases at `5603334`. Five independent changes to rights or attribution survived an upgrade, rollback and second upgrade.

At 200% native Firefox text zoom on a 320 × 480 viewport, the drawer left zero space for headlines. [#76](https://github.com/globalens/GlobaLens/pull/76) restores scrolling and keeps the freshness clocks in view. The matching [#67 disclosure](https://github.com/globalens/GlobaLens/pull/67) wraps enlarged labels and exposes both outlet timestamps. On the combined reader, keyboard navigation reached both outlets, the original link and credits at 320 × 480 and 320 × 568, with fresh and stale data. All four combinations passed on an isolated reader run. The broader application exposed an additional Firefox issue at 320 × 568. Only eight pixels of the focused Sources link stayed visible. At #76 head `96ec810` the drawer scrolls the whole focused control into view. The lead repeated native keyboard navigation at both heights with fresh and stale feeds. All 36 pixels of the link and its focus outline fit inside the drawer. Ordinary desktop and phone captures matched their previous versions pixel for pixel.

The original [desktop render report](docs/bakeoffs/p1-render.md) marks every desktop criterion met. The lead re-read all three saved C4 captures against [the preregistration](lab/p1-render/prereg.md#54-far-side-c4). At the orbit stop centred on 135° W, 0°, only 43 near-side probes ran. At 135° W, 50° S, none ran. The registered method calls for 50 at each stop, with at least 45 successful picks. The observed far-side results stand. Keep the near-side control open. Preserve the historical captures, agree any prospective method amendment before remeasurement, then rerun C4 on the M3 Pro and the reference Android. [#71](https://github.com/globalens/GlobaLens/pull/71) proposes a fixed distinct control grid for all cameras. [#72](https://github.com/globalens/GlobaLens/pull/72) corrects the historical report and checks phone submissions for complete raw evidence. The checked-in captures remain available. At `514be1b`, both phone commands distinguish zero successful picks out of 50 from zero eligible probes. A mixed result preserves the measured miss and names the missing camera coverage. The lead repeated the eight focused tests.

In [#70](https://github.com/globalens/GlobaLens/pull/70), Wrangler’s local Static Assets runtime served the exact HTML, scripts, SVGs and error document from the integrated export. Canonical page redirects preserved the query, and the real 404 script opened the globe from a synthetic story link in desktop and phone Chrome. Cache and security headers matched the export policy. The project preview server serves some non-canonical aliases directly. Use the native runtime for release routing checks and retain the preview for its local R2 fixture support. Head `23c8cc2` passed [hosted CI](https://github.com/globalens/GlobaLens/actions/runs/46488696622), with the native hosting test on x64 and the full test suites on x64 and arm64. On local integration `5bfe1b6`, the uncached private-week gate, native hosting and complete desktop and phone Chrome suite passed. Two clean builds matched byte for byte. Chrome independently found exactly the declared inline script hashes on all seven exported pages. Hosted Cloudflare behavior still awaits owner approval. [Native HTML handling](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/)

A local checkout combining the seven original PRs and their follow-ups through #36 passed the uncached `mise run check` with the private week. The same checkout passed the full `mise run test`, including the database, worker and disposable node suites, and `mise run web:check`. The two clean exports matched byte for byte and the shipped fonts passed the full fixture-week coverage check. Desktop Chrome and its mobile viewport passed the export's browser suite with one intentional skip. These results cover the assembled shell before the new globe and Lens were connected. The resolved rehearsal is preserved on the local branch `codex/local-p1-integration-rehearsal`. The shared branches still need these resolutions as they land.

- Preserve the thin `CLAUDE.md` pointer on main and carry #16's publisher-fence rule into `AGENTS.md`.
- Combine root check scripts, Turbo inputs, mise tasks and package exports from both parents. Regenerate the lockfiles from the resulting manifests.
- When the basemap joins CI, include `basemap.yml` in the tested workflow inventory. When #21 joins CI, its `db/Dockerfile` becomes the PostgreSQL pin that Renovate tracks. The SQL test builds that file. Retire the custom scanner for the former Python pin and test this relationship.
- When #24 joins CI, reconcile the Renovate description and ADR-0011 with uv's rolling release cutoff.

## What's next

Keep the globe and original-language Lens as the first release. Prioritize a reader's trip from a place to its sources, including the physical-phone test, before commissioning the node. The later Exposure work already has a validation gate against an attention-only baseline and a fallback if that comparison fails. Preserve that gate before investing in the longer historical replay and launch features. Revision 10 in #32 brings one later decision forward because the current source files already disprove the proposed article identity.

1. Land the main-based CI review in #31 first. It includes the original #14 commits and retires the expiring exception. The [static-shell landing PR](https://github.com/globalens/GlobaLens/pull/69) preserves #22, #28, #34 and #35 and reconciles the root manifests. The original simulated owner merge produced the same locally verified tree. Hosted CodeQL flagged the inherited script-extraction pattern. A build-time HTML parser cleared the finding. A Linux registry download also exposed a missing Docker blob host. The corrected head `3395aea` passed [both architecture suites and ci-ok](https://github.com/globalens/GlobaLens/actions/runs/46490319815) and [CodeQL](https://github.com/globalens/GlobaLens/actions/runs/46490319791). The shell’s original reproducibility check permits a metadata tag to move on two fallback pages. #63 makes the later full site byte-reproducible. After #31 lands, retarget the draft #69 to main. Its previous hosted run used the earlier base `097d31a`. A base edit alone does not start the required workflows. Push a normal empty commit on the PR branch, verify the new run uses the landed base, then review the shell for a merge commit. This sequence reproduced the expected shell tree locally. The #59 comparison branch also contains backend and kernel work with separate review requirements.
   The [interactive reader draft](https://github.com/globalens/GlobaLens/pull/77) starts at the exact #69 head. Head `ad8382d` has the same tree as the private reader at `38b34ca`. Its serial Chrome suite passed 111 cases with nine device-specific skips. All nine committed binary fixtures regenerated from invented inputs. It includes the reviewed inputs for #33 with its kernel tests and walkthrough, the forward provenance migration in #74, and the text and disclosure fixes in #76 and #67. Its predecessor preserved the exact simulated owner-merge trees for #31 and #69. On the broader local branch `codex/local-p1-cut-and-reader-nov30` at `a9f2f67`, all 27 uncached repository tasks passed with the private fixture week. The lead also ran 133 desktop and phone Chrome cases with nine profile skips, four native static-hosting cases and 37 signed publication and recovery cases. The basemap job validates PRs. Its separate scheduled artifact remains an owner decision. Retarget and recheck against the actual landing base after the parents merge.
2. Recheck the combined task 15 controls on the release candidate and a physical phone. #43 now clears a previous result when the next byte-limited page has no headlines. The same case on desktop and phone can continue into the requested language.
3. Recheck the integrated basemap fallback, headline byte budget and font/JS budgets on the eventual main-based head. Run the preregistered physical-phone measurements with the reference device.
4. Review #62 into the original publisher branch and obtain kernel review on #16 and #49. Review #64’s indexed layout, rolling upgrade and missed-compaction replay alongside its property tests and walkthrough. Review #50’s private checkpoint transfer and build durable CI coordination around #44, #47 and #50. The US VPS API takes a first-boot Bash script. Verify the backup, public pointer and boot receipts before proceeding past reinstall. Hosted measurements, deploy, rebuild and the soak follow owner authorization.
5. Land the stats reader, generated README and conditional report timer through their reviewed branches. Use the green hosted rehearsal and the strict reproducible export check when landing the web slices. Keep the provider’s local runtime check in CI. Confirm the same behavior on the owner-approved hosted preview. The web and node-paid infrastructure directories still have only a version constraint. Protected delivery, the release-lock approval and the close checklist remain outstanding. Use verified provider bills for actual spend. Keep missing or partial billing data explicit. Apply the reviewed identity decision in #32 before introducing P2’s article uniqueness constraint.

**Tool choices for this handoff.** Keep the desktop spike, publisher fixtures and static shell. Exercise HTTP ranges locally with #35. Cloudflare's [public bucket documentation](https://developers.cloudflare.com/r2/buckets/public-buckets/) describes the rate-limited, uncached `r2.dev` endpoint. Hosted checks must still cover headers, routing, range responses and cost. Use [GitHub required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) as the shared merge gate. In Codex, run the reviewed `mise run check` before calling work verified and record the command and any skips in the PR. The first #69 run raised a high finding although each analysis job completed successfully. Require CodeQL results at High or higher on PRs alongside `ci-ok`. GitHub applies the scanning rule on the PR and runs the CI status check again for the merge group. [GitHub code scanning merge protection](https://docs.github.com/en/code-security/concepts/code-scanning/merge-protection). A read-only check on 30 November found default workflow permissions set to read and permission for Actions to open PRs already enabled. Repository auto-merge was off. Main was unprotected and the repository had no rulesets or deployment environments. Claude’s hooks are tracked. This checkout now also contains an untracked, machine-specific Codex hook configuration. Its activation and coverage of the current shell are unverified. Codex follows the production restrictions explicitly and runs the repository gate before handoff. Keep production credentials in protected CI environments. The owner can disable the subscription-backed Claude review independently of the required checks. A push to main also runs release-please. It may open or update the release PR. Leave the release PR open until the owner approves publication. On a token-created release PR, GitHub can offer a write-authorized reviewer an approval button to start its checks. [Workflow controls](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows) · [GitHub Actions triggers](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)

## The phases

There is no calendar. A phase starts when the one before it has passed its definition of done (plan §10).

1. **First Light** (current): both GDELT streams run through a crash-proof ledger, and a static globe's Lens lists real headlines.
2. **The Lens**:
   - instant readouts in a Web Worker;
   - story groups;
   - an English gloss on every headline;
   - a second server with a rehearsed failover;
   - accessibility and mobile;
   - `/engine`.
3. **Infrared & E**: severity, the Exposure model, Press E, the bring-your-own-key vault and the pivot gate. This is the first stop point: a complete portfolio piece.
4. **Stories**: multilingual stories, cross-lingual search and shareable Shots.
5. **Crisis Ledgers**: crisis linking and quantification, the first weekly report, the MCP server and the first outside testers.
6. **Long Exposure**: a decade backfill, replayable as of any date.
7. **Wavefront**: how stories travel.
8. **Explain & Open**: computed-first explanations, open data and launch hardening. The site opens to the public.
9. **Agents & Launch**: the Analyst, the MCP App and the public launch.
10. **Depth & Hardening**: bake-offs, a timed rebuild from code, and frozen metrics.

## Decisions on record

- The site gets no domain until a task truly needs one (20 November 2026).
- Payment steps wait until a task needs them, and each one names the task and the amount.
- The project stays at or under $20 a month at every spending cap. Live AI for visitors is bring-your-own-key, and no GPUs are rented (plan §8 and §14).
- The desktop reference machine is an Apple M3 Pro (15 November 2026).

## How to work here

- **Think before you build.** For each task, read the plan and the phase's design note. Then look for a better way:
  - a newer tool, library or platform feature;
  - an open-source project that already solves the problem;
  - a simpler design.

  The plan is the default, not a cage. Decide what is best for the project, say why, and record it. A new dependency or service needs an ADR; a change of plan needs a plan revision pull request. The owner approves both.
- **Done means verified.** `mise run check` passes, the task's tests and evals pass, and the pull request says what was checked and how. Never report a result you did not run.
- **The owner decides** merges, money, production changes and publication beyond pull requests. Agents may push branches and open PRs. Keep one task per PR.
- **Keeping this file true.** At the end of every session, update "Where things stand" and "What's next". Do it in the same pull request as the work, or in a small docs pull request. Don't rely on chat history or on any one tool's memory.

## The UI bar

The UI is the product. It must be clean, fast, efficient and modern, and it is held to the same standard as the ingest.

- **The target.**
  - The P1 visual target in [`docs/design/p1/`](docs/design/p1/): six frames and a motion sketch.
  - The P1 note's §3.
  - The experience and design system in plan §4.
  - The tokens and the five primitives in `packages/ui` (#22).
- **Fast is measured, not felt.**
  - First paint is the SVG globe shipped with the page.
  - The size-limit budgets.
  - The Lens frame budget, checked under CPU throttling and on real devices.
  - No third-party script.
- **Accessible.** axe reports 0 serious issues, every control works from the keyboard, and every headline carries its `lang` and `dir`.
- **Modern means current.** Before building a screen, check what browsers and libraries offer now, and use whatever makes it better within the budgets.
- **Every phase ends with a polish pass**: a design critique and an accessibility review on screenshots, and no unfinished loading, empty or error state.

## Picking up the work

1. Read `AGENTS.md`, this file and the current phase's design note.
2. Read the open pull requests: `gh pr list --repo globalens/GlobaLens`.
3. Take the first step in "What's next" that is not the owner's. State the files, tests and alternatives before writing code. Use a separate checkout or disjoint files for each parallel writer.

## On the owner's machine

These notes are for agents running locally.

- **Tools.**
  - Run tools through `mise exec --`.
  - The local mise is old. It can't verify new Node releases, and it checks no signatures for OpenTofu, age or Conftest, so verify those by hand.
  - pyenv breaks on `.python-version`, and bare `pnpm` can't run pnpm 12.
  - The shell is zsh: never name a shell variable `path`.
- **Real data stays out of the repository.**
  - The real GDELT fixture week is at `~/Projects/GlobaLens-fixtures/gkg-week` (9 to 15 November 2026). Set `GLOBALENS_FIXTURE_WEEK` to run the week-long checks.
  - The fixture week and the task 11 live store beside it hold real headlines: never commit either.
- **Private rebuild evidence.** The disposable reproduction tests and their run instructions are in the ignored `.local/review/first-light-2026-11-30/REBUILD.md`. They exercise the reviewed source cut, delayed S3 pointer handoff, fresh restores and the two-archive selection case.
- **Claude Code sessions.** The sessions for tasks 5, 6, 7, 11, 12 and 18 are paused, each with a worktree under `.claude/worktrees/`.
