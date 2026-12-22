# infra/live/node-paid

The paid server: one OVH VPS-1, ordered by hand and imported. OpenTofu never orders it, cancels it or reinstalls it ([ADR-0027](../../../docs/adr/0027-ovh-vps-rebuild-contract.md), amendment).

- **Install or reinstall:** [`rebuild.yml`](../../../.github/workflows/rebuild.yml), started by a person ([runbook](../../../docs/runbooks/server.md)).
- **Firewall:** on the server itself, deny-all inbound ([ADR-0015](../../../docs/adr/0015-first-boot.md)). OVH's own network firewall is not used: it keeps no state, so closing everything there would also drop the answers to what the server asks for.
- **Not applied by anything yet.** `infrastructure.yml` leaves this stack out until the server exists and that workflow has an OVH key of its own, with the right `GET /vps/<server>/*` alone. The key that can erase the server stays in the environment `server`, for `rebuild.yml`. Until then it is checked by `infra/policy` and `mise run tofu:validate`.
