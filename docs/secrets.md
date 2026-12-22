# Secrets

Every secret GlobaLens uses: its name, what it is for, where it lives, who reads it, who makes
and rotates it, what someone holding it could do, and how to revoke it. **Never a value**, not
even an example of one.

The rules (CLAUDE.md, plan §9):

- A secret gets its row here in the same pull request that first uses it.
- Secrets never go in code, logs, telemetry, commit messages or the repository's history. A
  visitor's own API key is not a secret of ours and never reaches our servers: it lives only in
  `apps/vault` (Phase 3).
- A secret reaches a process as a file or through the provider's secret store, never as a value
  in a Compose file, a unit file or a command line.
- Rotation of the keys that GitHub uses for its own runs: every 90 days at most, and at once after
  a suspected leak.
- The server's storage keys (`r2_*` below) have no end date. With one, the server would
  stop reading or publishing on that day, and only a rebuild can give it new keys. Instead, each
  opens one bucket with the least rights that work. They change with a rebuild: once a year, and at once if someone
  may have opened the server ([how](runbooks/server.md#change-the-servers-storage-keys)). OVH's key
  has no end date either, because a rebuild is needed when something is already wrong.
- Where a secret expires on its own, the date goes in the "Expires" column; from Phase 2 a
  monthly timer on the paid node reads that column and opens an issue 30 days ahead.

## On the paid node

The first boot (`deploy/firstboot/firstboot.py`, ADR-0015) writes these to
`/etc/globalens/secrets/`, one file each: a folder only root may enter (mode 0700), holding files
any user may read (mode 0444). Compose mounts each file into the containers that name it
(`deploy/compose/node-paid/compose.yaml`), as `/run/secrets/<name>`; those containers do not run
as root. A rebuild reinstalls the node and makes all of them anew.

| Secret | For | Made by | Read by | Rotated by | Someone holding it could | Revoke |
|---|---|---|---|---|---|---|
| `postgres_password` | PostgreSQL's superuser, `postgres` | The first boot, on the node (32 random bytes, base64url) | The `postgres` container when it creates the cluster; the migration step (`db/migrate.sh`) | A rebuild | Do anything to the database, from inside the node's Compose network: nothing outside the node can reach PostgreSQL (no port is published; the firewall denies all inbound) | Rebuild the node |
| `migrator_password` | The role `migrator`: runs `dbmate`, owns the schema | The first boot, on the node | The migration step, which also sets it in the database at every start | A rebuild; or a new file and a restart of the stack (the migration step sets it again) | Change the schema, from inside the node | As for rotation |
| `worker_password` | The role `worker`: the poller and the tier-1 workers (and the publisher, with task 11) | The first boot, on the node | `poll`, `work`; set by the migration step | As above | Read and write the ingest ledger, from inside the node | As above |
| `readonly_password` | The role `readonly`: the role guard reads the ledger epoch; later `/stats` | The first boot, on the node | `cloudflared`'s role guard and daily report roles; set by the migration step | As above | Read the ledger, from inside the node | As above |
| `tunnel_token` | cloudflared's credential for the node's Cloudflare Tunnel | Cloudflare, when the edge stack (task 6) creates the tunnel; delivered by the first boot's bundle | `cloudflared` (`TUNNEL_TOKEN_FILE`) | The edge stack from CI rotates the tunnel's secret; then a rebuild delivers the new token (from Phase 2 the deployer can) | Run a connector for our tunnel and receive the traffic of its public hostnames. Phase 1 has none, so: nothing, until the API arrives in Phase 3 | Rotate the tunnel's secret in Cloudflare (through the edge stack). That a rotation cuts off a connector still holding the old token is confirmed in Phase 2 task 17 |
| `r2_raw_{access_key_id,secret_access_key}` and `r2_lake_write_{access_key_id,secret_access_key}` | Independent bucket credentials for raw and lake objects | Owner, in Cloudflare | Tier-1 worker | Owner through the protected rebuild bundle | Read and write the named bucket under its lock policy | Revoke that R2 key and replace its two files |
| `r2_lake_read_{access_key_id,secret_access_key}` and `r2_cdn_{access_key_id,secret_access_key}` | Lake reads and public writes | Owner, in Cloudflare | Publisher | Owner through the protected rebuild bundle | Read the lake, or write the public bucket, depending on the credential | Revoke the affected R2 key and replace its two files |
| `r2_exports_write_{access_key_id,secret_access_key}` | Storing the ledger's backups in `globalens-exports` (ADR-0039) | Owner, in Cloudflare: Object Read & Write on that bucket only | The nightly backup, which exists for a minute a night | Owner through the protected rebuild bundle | Read encrypted backups, replace or delete them | Revoke that R2 key and replace its two files |
| `r2_exports_read_{access_key_id,secret_access_key}` | Reading those backups when the database was lost | Owner, in Cloudflare: Object Read only on that bucket only | The publisher's start-up check | Owner through the protected rebuild bundle | Read encrypted backups | As above |
| `backup_key` | The age key that encrypts and decrypts the ledger's backups | Owner: `age-keygen`, then the one line that starts with `AGE-SECRET-KEY-` | The nightly backup and the publisher's start-up check | Owner through the protected rebuild bundle. Backups made with the old key need the old key, so keep it until seven newer backups exist | With the bucket's credential, read the ledger: file names, sizes, checksums and times | It opens nothing without the bucket's credential, so revoke that first; [the server's page](runbooks/server.md#change-the-servers-storage-keys) says why the key itself stays. To change it all the same: make a new key, and delete the old backups once a new one exists |
| `backup_ping_url` | Private address that hears whether last night's backup is good | Owner, in Healthchecks.io | The nightly backup | Owner through the protected rebuild bundle | Hide a missing backup | Rotate the check's ping key |
| `deploy_ping_url` | Private ping destination of the deployer: a release runs, waits or failed | Owner, in Healthchecks.io (a second check) | The deployer, on the host | Owner through the protected rebuild bundle | Send a false signal about releases | Rotate the check's ping key |
| `healthcheck_url` | Private address that hears whether both streams still arrive | Owner, in Healthchecks.io | Publisher | Owner through the protected rebuild bundle | Send a false liveness signal | Rotate the check's ping key |

Compose mounts each role's lake pair under `r2_lake_*` inside that container. The account ID for the R2 endpoint and the public pointer's URL are settings, not secrets: the bundle carries them and the first boot writes them to `/etc/globalens/node.env`. The image digests come from `deploy/prod.lock`.

The four database passwords never leave the node: no copy exists anywhere else, and none is
needed, because a rebuild restores the ledger from its backup and the public journal (ADR-0039), and
the new server makes new passwords. `backup_key` is the opposite: **it must outlive the server.** The
owner keeps a copy in a password manager. The four passwords are base64url so that `db/migrate.sh` can place them in SQL and in a URL without
quoting; it refuses any other character.

### Daily reporting credentials

`r2_analytics_token` comes with the first boot's bundle and is optional: without it the usage figures stay empty. `report_session` is made on the server just before each run, by `deploy/systemd/report-session.py`, and nobody has to renew it. The first boot also makes `/etc/globalens/report-input`, a directory for optional project-only USD evidence. See [ADR-0028](adr/0028-cost-evidence.md).

| Mount | Reader | Scope and rotation |
|---|---|---|
| `r2_analytics_token` | Reporting observer | Account Analytics Read permits activity queries for the account. The observer queries the six configured buckets. The protected environment rotates or revokes this token. |
| `report_session` | Report sender | A temporary R2 credential, signed on the server from the publisher's `r2_cdn_*` key. It can GET and PUT exactly `stats.json` and `cost.json` in the CDN bucket, for one hour. The publisher's key stays off the reporting containers. Revoking that key ends every session made from it. |

### The one-time token

| Secret | For | Made by | Read by | Lives | Someone holding it could | Revoke |
|---|---|---|---|---|---|---|
| The first-boot token (`glboot1.…`) | Fetching the node's bundle once, at first boot | `deploy/rebuild/server.py`, in the rebuild workflow: it encrypts the bundle, stores it in a private bucket, and puts a short-lived HTTPS address for it, its SHA-256 and its key into the token | The first boot, once | In the provider's user-data (served by its metadata service for the life of the instance) and in `/run/globalens/firstboot.token` until the first boot deletes it | Fetch the bundle and decrypt it (the node's bucket credentials and ping addresses) until the address expires (at most 30 minutes) or the bundle is deleted (once the node is up), whichever comes first | Delete the bundle. After first boot the token is spent, and containers cannot reach the metadata address (the firewall's forward chain) |

The bundle itself is never committed, logged or kept: it exists only between the rebuild
workflow minting it and the node fetching it. It is stored encrypted, because more than one token can
read that bucket: the bundle's own, and every one with a right to all R2 storage, such as both values of
`INFRA_CLOUDFLARE_TOKEN`. Its key is only in the token.

## In CI and with the owner

Rows for secrets other tasks introduce. Each task completes its row in its own pull request; the
names below are the ones those tasks use.

| Secret | For | Lives | Added by |
|---|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | The Claude review of each pull request | A GitHub Actions secret of the repository | Task 5 (pull request 14) |
| The OpenTofu state passphrase (`state_passphrase`) | Encrypting OpenTofu state and plans client-side | With the owner, escrowed | Task 6 |
| `INFRA_CLOUDFLARE_TOKEN` | OpenTofu's stacks, from `infrastructure.yml` (ADR-0038). For plans, Workers R2 Storage: Read. For applies, Workers R2 Storage: Edit, which can change or empty any bucket. 90 days | Two values: the `infrastructure-plan` environment holds the read-only one, `production` the other | Task 6, task 16 |
| `INFRA_STATE_KEY_ID`, `INFRA_STATE_KEY_SECRET` | The encrypted OpenTofu state. An R2 token for the bucket `globalens-tofu-state` alone: read-only for plans, read and write for applies. 90 days | As above | Task 16 |
| `INFRA_STATE_PASSPHRASE` | CI's copy of the OpenTofu state passphrase above. With the state bucket's key, it reads every stack's state | The same value in both environments | Task 16 |
| `CLOUDFLARE_WORKERS_TOKEN` | Putting up and taking down the free preview (`free-preview.yml`, ADR-0037), pull request pages (`site-preview-publish.yml`) and the site (`site.yml`, ADR-0038). Workers Scripts: Edit on the one account, 90 days. It can change any Worker there, and no storage, billing or DNS. Revoking it in Cloudflare stops all three | The same value in three environments, each limited to `main`: `free-preview`, `site-preview` and `production`. Never a secret of the repository, which any branch could read | The free preview |
| `PREVIEW_EDITION_TOKEN` | Reading the packed day. A fine-grained GitHub token for one private repository, Contents: Read-only, 90 days | The same environment | The free preview |
| `R2_CDN_KEY_ID`, `R2_CDN_KEY_SECRET` | Uploading a new map, from `basemap-publish.yml` (ADR-0038). An R2 token, Object Read & Write on the bucket `globalens-cdn` alone, 90 days. It can also change the news files there, which the publisher writes again every 15 minutes | A secret of the protected `production` environment | Task 16, task 18 |
| `OVH_APPLICATION_KEY`, `OVH_APPLICATION_SECRET`, `OVH_CONSUMER_KEY` | The rebuild workflow. Its rights are `GET /vps/<server>/*` and `POST /vps/<server>/rebuild` alone, so it can erase the server and cannot order, pay or cancel. Revoke it in OVH's API console | Secrets of the environment `server`, read by `rebuild.yml` alone. The owner is its required reviewer | The rest of task 7 |
| `OVH_SERVICE` | The server's name at OVH. Its address follows from it, so it stays out of the public logs | The same environment | The rest of task 7 |
| `BUNDLE_KEY_ID`, `BUNDLE_KEY_SECRET` | Storing the first boot's bundle for as long as a rebuild runs. An R2 token for `globalens-boot` alone, read and write. Someone holding it could delete the bundle or fetch it, and not decrypt it: its key is in the first-boot token. No key on the server opens that bucket. 90 days | The same environment | The rest of task 7 |
| `NODE_*` | The originals of the secrets the first boot's bundle carries: `NODE_R2_CDN_ACCESS_KEY_ID` becomes `r2_cdn_access_key_id`, and so on. The table above says what each one is for. The storage keys among them have no end date | The same environment | The rest of task 7 |
