# deploy

What production runs. Production is reached only through CI: merging a change to `prod.lock` is
the owner's approval, and the pull deployer on each node follows it (task 16). No session, human
or agent, deploys from here.

| Path | What |
|---|---|
| `prod.lock` | Which node is primary (`primary = "paid"`) and any planned stoppage (`[drill]`), in TOML. Released locks also carry the four OCI image-index digests and the source commit for the node and site |
| `compose/node-paid/compose.yaml` | The paid node's stack: PostgreSQL 18, the migration step, one poller, one tier-1 worker, one publisher and cloudflared behind the role guard. No port is published |
| `firstboot/` | What a node runs at its first boot: the deny-all-inbound firewall, then its secrets with a one-time token ([README](firstboot/README.md)) |
| `tests/unit/` | The stack, the images and the first boot checked without Docker. Part of `mise run check` |
| `tests/docker/` | The stack started, and the first boot run in a privileged container. Part of `mise run test` |

The images are built by `docker-bake.hcl` at the repository root, each for `linux/amd64` and
`linux/arm64` ([ADR-0014](../docs/adr/0014-node-images-and-stack.md)):

```bash
mise run images
```

builds all four for both platforms and keeps them in the build cache; nothing is pushed. To load
this machine's platform into Docker:

```bash
docker buildx bake --load --set '*.platform=linux/arm64'
```

## The lock

`prod.lock` is the one file that says what production runs. A pull request is the only way to change
it, and merging one is the owner's approval.

```toml
primary = "paid"                 # the node that may run the services

[drill]                          # optional: a planned stop
node = "paid"
services = ["publish"]           # Compose services, or a timer's name without "globalens-"

[release]
source = "<40-digit commit>"     # the site is built from it, and the node's recipe is read from it

[images]                         # one image for both architectures each, always by digest
postgres = "ghcr.io/globalens/postgres@sha256:<64 digits>"
migrate = "ghcr.io/globalens/migrate@sha256:<64 digits>"
worker = "ghcr.io/globalens/worker@sha256:<64 digits>"
edge = "ghcr.io/globalens/edge@sha256:<64 digits>"
```

| Part | Written by | Followed by |
|---|---|---|
| `primary`, `[drill]` | The owner | The node's deployer and the role guard |
| `[release]`, `[images]` | `images.yml`, together or not at all | The node's deployer. The site's workflow reads `source` |

`apps/worker/src/worker/prodlock.py` is the parser. A lock without `[release]` is valid and releases
nothing.

## How a release is made

1. A pull request is merged to main.
2. [`images.yml`](../.github/workflows/images.yml) builds the node images whose files changed, for
   both architectures, and publishes them to GitHub's registry.
3. It opens, or refreshes, one pull request from `deploy/next-release` with the new digests.
4. The owner presses **Approve workflows to run**, reads the change and merges it.

A change to documentation, tests or infrastructure alone makes no release. An image whose files did
not change keeps its digest, so the server does not restart it
([ADR-0036](../docs/adr/0036-publishing-images.md)).

## Render a release locally

The renderer requires a complete release. In an isolated checkout of the commit proposing
or approving it, the following command resolves the exact service images and lock mounts.
The node's explicit env file supplies its operational settings and paths to secret files.
Keep the rendered model local.

```sh
python3 deploy/release.py compose --checkout "$approval_checkout" \
  --env-file "$node_env_file" > "$work_dir/compose.json"
docker compose -f "$work_dir/compose.json" config --images
```

The report timer must use this same model and explicitly select its one-shot report
service. The default node startup leaves the reports profile inactive. The protected
controller must complete the identity and approval checks in ADR-0029 before using
the model for a rollout.

## The role guard

cloudflared starts only through `python -m worker.guard`, the entrypoint of its image
(`apps/worker/src/worker/guard.py`). It runs cloudflared only if `prod.lock` names this node
primary with no drill stopping it, and this node's database is at the ledger epoch of the
published `now.json` or later. Otherwise it exits with 75 before cloudflared runs, and the
container's restart policy asks again. The same guard will front the API, the taste proxy, the
admin app, light jobs and timers as they arrive (AGENTS.md, Roles).

Until the publisher has written its first `now.json`, the guard cannot read the published epoch,
so cloudflared stays down. On a fresh pre-epoch ledger, poll, work and publish can start when the public pointer is confirmed absent. Once a pass has finished, the same missing object stops all four. A writer also stops when the public pass number is ahead of the database. See [ADR-0025](../docs/adr/0025-phase-one-node-publisher.md). In production `GL_NOW_JSON` is the data plane's public `https://`
address of `cdn/now.json`, never the node's own copy.

## Running the stack locally

`mise run test:node` does it in a throwaway project with no internet and removes it afterwards.
By hand, with images built as above and a folder of secret files laid out as the first boot
writes them (`docs/secrets.md`):

```bash
docker compose --env-file node.env -f deploy/compose/node-paid/compose.yaml up -d
```

where `node.env` sets every variable the top of `compose.yaml` lists.

If a test run is killed, its stack can be left behind, with its volumes. Remove any with:

```bash
for p in $(docker compose ls --all --quiet --filter name=gltest-); do docker compose -p "$p" down --volumes; done
```
