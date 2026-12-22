# ADR-0035 · Follow the lock with a small program of our own

Status: proposed · 21 December 2026 · Phase 1 task 16

## Context

The server takes no inbound connection and has no SSH. It has to fetch an approved release itself, and put the last good one back when the new one fails, with nobody watching. It has 4 GB of memory, most of it promised to PostgreSQL and the workers.

Any tool we pick must handle six things: a migration that succeeds before a start that fails, a planned stop in the lock's `[drill]` table, the role guard's "not on this node", a deployer that updates itself, a power cut half-way, and a full disk.

## Prior

We expected a maintained tool to win. Polling Git, pulling images and starting Compose is a solved problem, and code we do not write has no bugs of ours.

## Options

Read on 21 December 2026.

| | What it does | Goes back by itself? | Knows our lock and guard? | Memory between releases |
|---|---|---|---|---|
| **[doco-cd](https://github.com/kimdre/doco-cd)** 0.144 (Apache-2.0) | Polls Git, runs Compose, waits for health, retries, updates itself | No, for Compose. It reports the failure and retries. Only Swarm goes back, service by service | No | A daemon that is always there. Its authors say "tiny"; they publish no figure |
| **[Komodo](https://github.com/moghtech/komodo)** 2.4 (GPL-3.0) | A server, a database and an agent, with a web page | No | No | The most of the four: it needs its own database |
| **[Watchtower](https://github.com/nicholas-fedor/watchtower)** fork 1.25 (Apache-2.0) | Follows image tags. The original is archived | No | No. It has no notion of an approved set | A small daemon. The project itself advises against production use |
| **[Podman auto-update](https://docs.podman.io/en/latest/markdown/podman-auto-update.1.html)** 6.2 | Follows image tags, one systemd unit at a time | Yes, one unit at a time | No. It would also replace Docker and Compose here | None: a timer |
| **Our own**, about 700 lines with its comments | This ADR | Yes, the whole release | Yes | None: a timer |

## Decision

`deploy/deployer/deploy.py`: standard-library Python on the server's own `python3`, started by a systemd timer every two minutes. It drives `git`, `docker` and `systemctl`, and keeps its memory in one small JSON file.

doco-cd is the best of the others and came close. What decided it is that going back and obeying the lock are the hard part, and it does neither. We would run its daemon with the Docker socket, and still write the program that wraps it.

Four choices keep ours explainable:

- **One checkout, not a folder per release.** Paths never change, so a container is replaced only when its image or its recipe did.
- **The deployer runs from a copy outside the checkout.** The old copy asks the new one to `check` itself, and hands over only when the release is good.
- **Three outcomes.** *Good*; *broken*, which goes back and is not tried again until the lock changes; and *later* (no network, no room, guard refused), which touches nothing.
- **Roles are read apart from the release.** A planned stop is obeyed even when the rest of the lock cannot be read, and within about two minutes during a roll-out.
- **The database never goes back.** Releases only add to the schema (AGENTS.md), so the code before a migration still works after it.

## What would change the answer

A second long-running stack per server, or doco-cd gaining a whole-project rollback with a hook that can say "not on this node".

## Phase 2: signed images

`Node.verify` runs before anything is fetched. Today it checks that the release's source is on main; the parser already pins every image to its repository and digest. Signature checks go there.

## Consequences

- The code is ours to keep right. Its tests cover every row of the table in `deploy/README.md`, and the rehearsal runs it against a real engine.
- The deployer is root and drives Docker, as any of the others would be. It accepts no connection, and what it runs comes only from main.
- An older deployer has to read what a newer one wrote, because a release can go back. So the lock may name an image that the parser does not know, and the state file may hold a field the program does not know. A new image therefore takes two releases (`deploy/README.md`).
- A release without the deployer's own timer and service is refused. Nobody could log in to bring them back.
- The firewall belongs to the first boot, not to a release. Changing it means a rebuild.
- If main's history is rewritten, the server stops following it. The alarm sounds, and a rebuild is the way out.
- After a reboot Docker starts the containers itself, under the lock from before. The role guard in each of them still asks the published epoch, and the deployer reads the newest lock within a minute or so.
- `deploy/release.py compose` is gone: `deploy/node-compose` is the one way to call Compose on the server.
- To undo: rebuild the server with a first boot that installs something else. A release cannot remove the deployer.
