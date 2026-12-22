# ADR-0027: Rehearse the OVH US VPS reinstall as a Bash request and a durable task receipt

Proposed · 2026-11-30 · Phase 1, tasks 7 and 19

## Context

The paid-node drill reinstalls an existing VPS in place. ADR-0015 established the firstboot
firewall and one-time bundle protocol. Its delivery sketch assumed cloud-init. OVH's US VPS
schema exposes a beta `POST /vps/{serviceName}/rebuild`. Its required `imageId` is a string and
its optional `postInstallScript` is a Bash string run once on first boot. The response is a
`vps.Task`. The schema specifies neither an idempotency key nor a script length or retention
policy. [OVH US machine-readable VPS schema](https://api.us.ovhcloud.com/1.0/vps.json) ·
[OVH VPS servers reference](https://developers.us.ovhcloud.com/reference/bare-metal-cloud/vps/servers/)

## Options and decision

Use the existing firstboot program and host firewall. Render a Bash script for this specific
VPS operation. Cloud-config is an input to other provisioning interfaces. The OVH provider v2.25.0
VPS resource manages the order and supports image changes, but its schema lacks
`postInstallScript`. Keep the order's lifecycle protection and design a separately approved
CI operation for the drill. [OVH provider VPS resource](https://github.com/ovh/terraform-provider-ovh/blob/v2.25.0/docs/resources/vps.md)

Package the approved program and firewall in the script. This works before Git is installed or
outbound source downloads are available. For this design, gzip and base64 are transport encodings.
The trust root is the owner-approved release and its independent source digests. A future protected
runner must obtain the launcher template, program and policy SHA-256 values from that release and
the token digest from its trusted minting step. Recomputing expected hashes from untrusted input
at submission time would defeat the checks. The guest checks the decoded bytes, installs them in
an immutable release directory and runs its isolated system Python. It stages the token with
mode `0600` under `/run` and removes it after success or failure.

The script contains a temporary bearer credential. Treat the whole request body, including
encoded fields, as secret. The local journal records the request digest, operation, service,
deadline, provider task ID and terminal result. Keep it private. Use safe digests and state
summaries for diagnostics. Preserve the existing 30-minute maximum lifetime for the bundle URL.
If provider retention or queue latency makes this method unsuitable, revisit credential delivery
before enabling a drill. If the verified script exceeds the provider's accepted size, consider a
small verified fetcher of immutable source with a separately pinned digest.

## Recovery contract

1. A future protected runner resolves `GET /vps/{serviceName}/images/available` on the selected
   service and checks the selected image details at `.../images/available/{id}`. It must verify
   the target service, approved image, pre-drill backup and published pointer, drain/fence and
   check for an existing reinstall before a submission. The local renderer takes the resulting
   approved image ID and available IDs. [OVH VPS images](https://developers.us.ovhcloud.com/reference/bare-metal-cloud/vps/images/)
2. Reserve one intent per service before submitting. The local model uses exclusive filesystem
   publication. Only the caller that creates the intent may issue the fake POST. Any restarted
   caller, including one that lost the response, retains that reservation. Investigate ambiguous
   results. A task listing can identify candidates but cannot establish which operation they belong
   to. Resume only with an original submission receipt independently bound to the service, operation,
   canonical request digest and returned task ID. Preserve conflicting evidence for an operator.
3. Read `GET /vps/{serviceName}/tasks/{id}` for the known ID and require task type `reinstallVm`.
   Poll `todo` and `doing` within the recorded deadline. `paused`, `blocked`, `waitingAck` and an
   elapsed deadline require operator attention. `error` and `cancelled` end the provider stage in
   failure. Persist terminal states so a later stale poll cannot reverse the outcome.
4. A `done` task starts guest verification. The drill still needs the expected release on the guest,
   its firewall and firstboot receipt, the restored schema, seeds and ledger, and a new published
   sequence that advances from the pre-drill pointer. With a missing or failed guest check the
   drill remains incomplete. A second destructive POST cannot repair this ambiguity.

## Evidence and remaining gates

`deploy/tests/unit/test_ovh_rebuild.py` rehearses source and token validation, concurrent runners,
response loss, independent receipt recovery, all provider states, deadlines and conflicting results.
`deploy/tests/docker/test_firstboot.py` runs the rendered Bash twice in a Debian guest with synthetic
input, no network, two writable tmpfs mounts and all Linux capabilities dropped. It checks source
and token bytes, token permissions and cleanup, guest failure, and a repeated invocation.
The existing firstboot suite separately exercises the real guest program and nftables.

## Durable records across runner replacements

Keep the directory-backed journal for a single shared, private rehearsal filesystem. Its existing
file names and record format remain readable. For a shared decision, provide the exact approved release, source generation and the
checkpoint returned by ADR-0026's disposable restore. A restored archive is consistent at the
time of the dump. An active source can accept a new interval immediately afterwards while the
public pointer stays unchanged. A local PostgreSQL replay accepted an interval in this window
and reissued its reserved sequence after restore. Shared submission requires independent
evidence covering both the database and the publication origin.

```python
binding = Checkpoint(release=approved_commit, key=verified_checkpoint_key)
cut = CutoverEvidence(authority_reader, release=approved_commit, source_generation=generation)
journal = Journal(ExportsReceipts(decision_client), intent, checkpoint=binding, cutover=cut)
```

Before stopping the source, the protected coordinator conditionally creates a single
`p1/rebuild-authority/{sha256(service)}/hold.json` in the private exports bucket. The v1
record binds the canonical service, operation UUID, request digest, deadline, release,
independently identified source generation and digest of the durable original access record.
Concurrent dispatches for that service compete for the same hold. For the held operation
the coordinator creates `{operation}/ready.json` under that prefix only after it has verified
the durable source-write barrier, drained writers, fenced outstanding object publication,
and restored the archive against the retained origin. It binds the SHA-256 of the exact hold
bytes, checkpoint key, database-cut evidence digest and origin-fence evidence digest.
Those private evidence records and the original access record must remain available for
independent recovery. An unaccounted writer or ambiguous origin write keeps readiness open.

The submission runner has read access to the authority records. Its separate journal capability
permits reads and conditional puts on the three decision keys only. The protected coordinator
owns the authority writes. Supplying two clients with the same bucket-wide credentials would
break this separation. R2 temporary sessions support operations and key/prefix restrictions.
Credential issuance and verification on the actual account require protected CI.
[R2 temporary credentials](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)

Establish custody at first provisioning. The protected issuer retains the parent credentials
and records which release and source generation received each expiring session. The publisher
needs its content-addressed live objects and the pointer. Reports need only their named
objects. Confirm the owners of account tokens, user tokens, administrators and Workers
bindings that can also write to the CDN. An incomplete inventory keeps the drill blocked.
The current node reads a static access-key pair. Session renewal, issuer fencing and verified
guest identity remain implementation gates. [R2 credential scopes](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)
· [Workers bindings](https://developers.cloudflare.com/r2/get-started/workers-api/)

Hold issuance for the old generation and account for outstanding grants. A request signed
earlier may already be in flight. With all publishers bound to the reviewed conditional
writer, the frozen ledger's highest reservation must match the finished pass and retained
origin manifest. Both the ledger and the origin must be empty for a first publication.
An unfinished reservation above the retained pass needs reconciliation. The protected check
reads the origin. It does not modify a bucket policy during a drill. R2 locks allow the first
creation of an absent object, and its asynchronous access logs can omit requests.
[Conditional operations](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)
· [Bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)
· [Data access logs](https://developers.cloudflare.com/r2/buckets/data-access-logs/)

An owner-approved cancellation before submission uses the same hold. The coordinator records
`{operation}/abort.json` with the exact hold digest and the abort decision. The source recovery
runner calls `confirm_abort()` with that hold and reaches a durable decision even when the
archive has yet to be made. Abort and submit contend on the same create-only intent key. A
preexisting abort request stops a new reservation. If the actions overlap, the first durable
decision wins. Only readback of this operation's matching abort allows recovery to restore the
original grants on the verified source. A lost abort response can be reconciled by repeating
that readback. An existing or uncertain submission keeps the source stopped for reconciliation.

The three private objects under `globalens-exports/p1/rebuild/` share a service-derived prefix.
The protected caller supplies the same canonical service identifier to every dispatch, so
independent dispatch IDs contend for the same slot. The intent binds the operation, service,
approved release, checkpoint, request digest and deadline. Each object uses a conditional
create and bounded reads. A successful conditional create followed by matching intent readback
gives that runner the one submission opportunity. An existing claim, even with identical bytes,
gives no permit. A lost or malformed reply fails closed. If the store has no claim, a fresh
runner can still win a confirmed create. The origin is strongly consistent and its native
conditional PUT rejects a second creation while the key exists. [R2 conditional operations](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) · [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/)

After possible submission, a replacement with the matching intent may reconcile the original
response or a separately authenticated submission receipt. A known task ID permits polling
only. Terminal observations are write-once. A successful provider task leads to guest
verification, restore and publication continuity checks. An unknown outcome or expired deadline
never frees the slot. This P1 protocol covers one in-place drill per service. A successor drill
needs an approved handoff that preserves the previous completion and prevents reuse of stale
authority. Deleting a claim to retry defeats the fence.

The authority and journal use the existing private exports bucket. The independent issuer and
its path-scoped access are trust boundaries. A privileged deletion can defeat this
cooperative fence. Runners must keep the service, task ID, credentials, request body and
checkpoint material out of public artifacts and logs. Actions environments and concurrency can
govern live jobs. Cancellation can terminate a runner before cleanup, and people with repository
read access can download artifacts. [Actions cancellation](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-cancellation) · [Artifact access](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

`deploy/tests/unit/test_rebuild_receipts.py` exercises two fresh processes, distinct working
directories, independent dispatches, ignored private task fields, lost replies, conflicting
terminal results and storage failures against an offline exports double. The cutover tests cover legacy
recovery, missing proof, two dispatch IDs for one source, simulated concurrent decisions,
mixed-generation evidence, timeouts and restart after an uncertain abort. The protected
coordinator that verifies the two write barriers and issues these records, protected credential
issuance, obtaining an authenticated task receipt, guest attestation, safe restore ordering
and a real owner-approved drill remain open. This change adds no workflow or provider caller.

## Selecting the archive on the replacement

The protected runner calls `deploy.rebuild.guest.planned_guest_restore` after the correlated
reinstall task reaches `done`. The function reads the hash-addressed checkpoint key from the
winning shared reservation, checks the separate protected hold and ready records again, and
hands verified private files to the existing `db/rebuild/restore.sh` adapter on the selected
target. Two successful archival snapshots can have the same public sequence and manifest while
differing by a recently accepted interval. The journal selects the snapshot for this operation.
A historical reservation lacking these bindings stays in manual recovery. A later losing abort
request cannot replace a completed winning submission. A winning abort never admits a restore.

The cutover release names the approval checkout. The committed lock pins the separate image
source and explicitly stops poll, work, publish, cloudflared and, when shipped, reports on the
paid receiver. The protected runner must keep this checkout immutable, maintain the source
fence, authenticate the guest and run only PostgreSQL and migrations through verification.
A changed authority record, lock or origin, failed restore or lost response leaves the drill held.
If a restore may have committed, preserve its database for independent read-only reconciliation.
The firstboot receipt, inspection of the actual guest and images, owner approval to start
services and evidence of publication advancing remain separate steps.

## Amendment, 21 December 2026: the workflow that uses it

Proposed. `rebuild.yml` installs the server, or starts it again from nothing. It keeps this ADR's request (`contract.py`) and one of its rules, that the destructive POST is sent once and never repeated.

**It does not use the durable journal** (`journal.py`, `receipts.py`, `cutover.py`, `guest.py`). The journal lets a second runner take over a rebuild that has to lose no data. Here a person starts one run, GitHub allows one at a time, and a run that loses OVH's answer stops and says so. Those files stay as they are, on hold with the drill they were written for.

**A server that has published is erased only if its ledger can come back** (ADR-0039). The run follows the journal from `now.json` to a backup that opens, or to the first pass, with the keys the new server will use (`deploy/rebuild/history.py`). If there is a gap, it stops before OVH is asked. The new server then restores by itself: the deployer asks the role guard before it starts anything, and the guard rebuilds the ledger. The run is green only when the public pointer has a higher number than the old server left. `deploy/tests/rehearsal` does this on a bare machine.

**The order is made by hand, and imported.** `infra/live/node-paid` uses the provider `ovh/ovh` 2.27.0 (MPL-2.0), pinned with its checksums. That provider can place an order, cancel it on a destroy, and reinstall on a new `image_id`. So the stack holds one imported server with `prevent_destroy` and `ignore_changes = all`, and `infra/policy` refuses the stack without both. The alternatives were to let OpenTofu place the order, which needs a key that can spend money, and to reinstall through `image_id`, which cannot pass a first-boot script.

**The key in CI is the stronger protection.** It has two rights: look at this server, and reinstall it. No plan and no mistake in a workflow can cancel the order with it.

**Only a real server can show** that OVH accepts a script of about 17,000 characters, runs it once as root on its Debian 13 image, and finishes inside the 30 minutes the bundle's address lives. The endpoint is still marked beta.
