# deploy

What production runs. Production is reached only through CI: merging a change to `prod.lock` is
the approval, and the pull deployer on each node follows it (task 16). That makes the rule that only
the owner can change `main` the owner's first step. No session, human
or agent, deploys from here. Putting the server online the first time:
[docs/runbooks/server.md](../docs/runbooks/server.md).

| Path | What |
|---|---|
| `prod.lock` | Which node is primary (`primary = "paid"`) and any planned stoppage (`[drill]`), in TOML. Released locks also carry the four OCI image-index digests and the source commit for the node and site |
| `compose/node-paid/compose.yaml` | The paid node's stack: PostgreSQL 18, the migration step, one poller, one tier-1 worker, one publisher and cloudflared behind the role guard. No port is published |
| `deployer/` | The program on the server that follows the lock |
| `node-compose` | `docker compose` with the running release's files, settings and images |
| `systemd/` | The server's timers and services: the deployer and the daily reports |
| `release.py` | What CI runs to publish the images and propose a release |
| `rebuild/` | `server.py` installs the server or starts it again from nothing, for [`rebuild.yml`](../.github/workflows/rebuild.yml). The journal beside it, for a rebuild that loses no data, is on hold |
| `firstboot/` | What a node runs at its first boot: the deny-all-inbound firewall, its secrets with a one-time token, then Docker and the deployer ([README](firstboot/README.md)) |
| `tests/unit/` | The stack, the images and the first boot checked without Docker. Part of `mise run check` |
| `tests/rehearsal/` | The whole path on a bare machine: first boot, a release, an update, a broken release, a reboot. Runs in CI on both architectures (`rehearsal.yml`) |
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
it, and merging one is the approval.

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
nothing. The deployer and the role guard read `primary` and `[drill]` first and obey them even when the
release part cannot be read.

**A new image takes two releases.** The lock is always read by the programs of the release before it.
So first add the image to `INPUTS` in `release.py` and to the recipe: the lock then names it, and the
older parser lets it pass. Add it to `IMAGES` in `prodlock.py`, which makes it required, in a later
release. To drop one, go the other way round.

## How a release is made

1. A pull request is merged to main.
2. [`images.yml`](../.github/workflows/images.yml) builds the node images whose files changed, for
   both architectures, and publishes them to GitHub's registry.
3. It opens, or refreshes, one pull request from `deploy/next-release` with the new digests.
4. The owner presses **Approve workflows to run**, reads the change and merges it.

A change to documentation, tests or infrastructure alone makes no release. An image whose files did
not change keeps its digest, so the server does not restart it
([ADR-0036](../docs/adr/0036-publishing-images.md)).

## How the server follows it

`globalens-deploy.timer` starts [`deployer/deploy.py`](deployer/deploy.py) every two minutes. The
server asks, so no port is open and nothing outside holds a key to it.

```
 fetch main ─▶ read the lock ─▶ stop what it forbids ─▶ same release? ─yes─▶ keep it up
                                                            │ no
                              pull by digest ◀──────────────┘
                                    │            up to here the running release is untouched
                                    ▼
     check out ─▶ database ─▶ migrate ─▶ ask the role guard ─▶ start ─▶ watch for a minute
                                                                          │
                       remember it, install its timers ◀─ holds ──────────┤
                       go back to the last good release ◀─ fails ─────────┘
```

Two rules:

- **Roles come from the newest lock. Only the release can go back.** A bad release cannot undo a
  planned stop.
- **A failed release is left alone until the lock changes.** To try the same one again, merge any
  change to `prod.lock`, or revert it and merge it again.

| What happens | What the server does |
|---|---|
| The new release crashes, publishes nothing for 25 minutes, or its migration fails | Goes back to the last good release. A finished migration stays, because the code before it must work with it |
| No network, or the registry is down | Keeps what it has and asks again in two minutes |
| The disk is too full | Removes old images. If that is not enough, it keeps what it has. If it fills up in the middle, it goes back |
| The power goes in the middle | The next run finishes the work. After three cuts in the same release, it goes back. Lock files and half a checkout that a killed Git left are cleared |
| The lock's release part cannot be read | Obeys the roles, keeps the last good release up, and says so |
| The release lacks the deployer's own timer or service | Refuses it before anything is touched |
| Two runs at once, or a report or a backup is running | The second one does nothing |
| The deployer itself changes | The old one tests the new one first, and hands over only after a good release |
| `[drill]` or `primary` says stop | Stops those services and timers first, before anything else. During a roll-out it looks at the lock again every two minutes and after each download |
| `publish` is stopped by a drill | No release goes out: a release has to show that it publishes. It waits and says "later" |
| Main was force-pushed | Ignores it, so an old lock cannot be replayed |

The monitor (a second Healthchecks.io check, `deploy_ping_url`) hears of every run: a success, a
failure with its reason, or silence. There is no SSH, so this is how a failed release is noticed.

Every `globalens-*.service` and `globalens-*.timer` in `systemd/` is installed with the release. A
job's timer runs only while the lock lets its name run here, and its service must hold
`/run/globalens.lock` shared, so that no release starts in the middle of a backup. Jobs call Compose
through [`node-compose`](node-compose), which knows the running release's images.

Why not an existing tool: [ADR-0035](../docs/adr/0035-pull-deployer.md).

## The role guard

cloudflared starts only through `python -m worker.guard`, the entrypoint of its image
(`apps/worker/src/worker/guard.py`). It runs cloudflared only if `prod.lock` names this node
primary with no drill stopping it, and this node's database is at the ledger epoch of the
published `now.json` or later. Otherwise it exits with 75 before cloudflared runs, and the
container's restart policy asks again. The same guard will front the API, the taste proxy, the
admin app, light jobs and timers as they arrive (AGENTS.md, Roles).

Until the publisher has written its first `now.json`, the guard cannot read the published epoch,
so cloudflared stays down. On a fresh pre-epoch ledger, poll, work and publish can start when the public pointer is confirmed absent. Once a pass has finished, the same missing object stops all four. A writer also stops when the public pass number is ahead of the database. See [ADR-0025](../docs/adr/0025-phase-one-node-publisher.md). In production `GL_NOW_JSON` is the public `https://`
address of `now.json` in the bucket `globalens-cdn`, never the node's own copy.

## Running the stack locally

`mise run test:node` does it in a throwaway project with no internet and removes it afterwards.
By hand, with images built as above, a folder of secret files laid out as the first boot writes
them (`docs/secrets.md`), and two files of settings that together set every variable the top of
`compose.yaml` lists:

```bash
GL_NODE_ENV=node.env GL_IMAGES_ENV=images.env deploy/node-compose up -d
```

If a test run is killed, its stack can be left behind, with its volumes. Remove any with:

```bash
for p in $(docker compose ls --all --quiet --filter name=gltest-); do docker compose -p "$p" down --volumes; done
```
