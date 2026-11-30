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

The journal uses one shared private directory per rehearsal. A disposable CI runner needs a
durable, access-controlled coordination mechanism across runs before this design can submit jobs.
The production trust path, secret issue/revocation, transport, protections against simultaneous
active drills, guest attestation, restore sequencing and rollback remain CI work. This proposal
adds no provider client, workflow or executable rebuild command. The owner must qualify the US
account, image and real provider behavior and authorize any eventual protected drill.
