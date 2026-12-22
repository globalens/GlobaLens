# deploy/firstboot

What a GlobaLens node runs once, as root, the first time it boots after an install: it closes the
node to all inbound traffic, takes its secrets with a one-time token, then installs Docker and the
deployer. From there the node follows `deploy/prod.lock` by itself. Why it is built this
way: [ADR-0015](../../docs/adr/0015-first-boot.md). The secrets it writes:
[docs/secrets.md](../../docs/secrets.md).

| File | What |
|---|---|
| `firstboot.py` | The program: `run` (lock down, take the secrets), `install` (swap, Docker, the checkout, the deployer), `firewall` (write, load and check the firewall; also run at every boot), `check` (compare the loaded firewall with `firewall.nft`). Standard library only, on the node's own `python3` |
| `firewall.nft` | The firewall, one nftables table (`inet globalens`): all inbound traffic denied, the metadata address refused to containers, no published port reachable |
| `ruff.toml` | Holds `firstboot.py` to Python 3.11, the oldest `python3` a Debian or Ubuntu node may have |

## What `run` does

In this order, every step safe to repeat (the program's docstring has the detail):

1. Writes `/etc/nftables.conf` from `firewall.nft`, loads it and checks it rule for rule. If the
   check fails, it stops there: a node whose firewall did not load takes no secret.
2. Installs `globalens-firewall-check.service`, which runs `firstboot.py firewall` at every boot,
   and a drop-in that makes `docker.service` require it, so no container starts on a node whose
   firewall is not this repository's. Another keeps `nftables.service` from flushing every table
   when an update of its package restarts it: Docker's rules are among them.
3. Masks sshd. There is no SSH to a node; it changes only through CI.
4. Generates the four database passwords, if missing. They never leave the node.
5. Reads the one-time token, fetches the bundle it names over HTTPS, checks its SHA-256, decrypts it and writes
   its secrets, one file each, and its two settings to `/etc/globalens/node.env`. The token file is
   deleted afterwards, whether or not that worked; a node that has finished this step reads no
   token again.

## What `install` does

1. Adds 2 GB of swap.
2. Installs Docker from Docker's own Debian repository. The signing key is checked against a digest
   and the four packages have exact versions, both in `firstboot.py`. They are held, so Debian's
   automatic security updates leave Docker alone. Those updates may reboot the server at 04:30 UTC.
3. Clones main to `/opt/globalens`.
4. Lets the [deployer](../deployer/deploy.py) install itself and its timer.

A failure of the network is tried again for about two minutes. If `install` stops, it says why to the
deployer's monitor (`deploy_ping_url`), because no deployer is there yet to do it. To move to a new Docker version,
change it in `firstboot.py` and rebuild the node.

## The token and the bundle

The token is `glboot1.` followed by the base64url (padding optional) of
`{"url": "https://…", "sha256": "<64 lowercase hex>", "key": "<64 lowercase hex>"}`. The digest is of
the bundle as it is stored, encrypted with that key (`seal` and `unseal` in `firstboot.py`). Decrypted, it is
`{"v": 1, "secrets": {…}, "settings": {…}}`. [The secrets inventory](../../docs/secrets.md) lists the
secrets. The settings are `GL_NOW_JSON`, the public address of `now.json`, and `GL_R2_ACCOUNT_ID`.
The program refuses a bundle with a name it does not know or without one it requires, so adding a
secret means adding it to `BUNDLE_SECRETS` in `firstboot.py`, a `NODE_<NAME>` line to
`.github/workflows/rebuild.yml` and a row to `docs/secrets.md`, in the same pull request.

## Delivery on the paid VPS

The provider contract and its local rehearsal are described in [ADR-0027](../../docs/adr/0027-ovh-vps-rebuild-contract.md).

- **How the node gets this program and the token.** The OVH US VPS rebuild body takes an
  `imageId` from this VPS's available images and a Bash `postInstallScript`. The offline renderer
  includes digest-checked copies of the approved `firstboot.py` and `firewall.nft` in the script.
  The launcher installs them under `/opt/globalens-firstboot/<approved-commit>/`, stages the
  one-time token in a private directory under `/run`, then calls `firstboot.py run --node paid` and
  `firstboot.py install`.
  The boot-time firewall unit can refer back to these persistent files. The first real
  rebuild shows whether OVH takes a script of this size and runs it once, as root, in time.
- **Minting the token.** The rebuild workflow ([`deploy/rebuild/server.py`](../rebuild/server.py);
  how to use it: [the server runbook](../../docs/runbooks/server.md)) builds the bundle, encrypts it, stores it in
  a private R2 bucket, gives it a presigned address that expires within 30 minutes, puts that
  address, the bundle's SHA-256 and its key in the token, and deletes the bundle when it ends. The bundle
  never enters the repository, a log or a workflow's output.
- **A change to the firewall** reaches a node with a rebuild, not with a release: the boot-time
  check runs from the approved copy above.
- **`infra/live/node-paid`** follows task 6's state-encryption convention for every stack under
  `infra/live`.
- **Phase 2** adds one input rule to `firewall.nft`: WireGuard from the free node's fixed address.

## Tests

```bash
mise run check       # deploy/tests/unit: the token, the bundle, the comparison, a whole run on a temporary root
mise run test:node   # deploy/tests/docker: the first boot as root in a privileged container, and the stack
```

`deploy/tests/docker/test_firstboot.py` boots the program for real in a privileged Debian 13
container, around which `firstboot_lab.py` builds network namespaces standing for the internet,
the provider's metadata address and a container behind a published port. It checks what gets in
and out before and after, tampers with the firewall three ways, and reloads it beside another
table. Privileged means the container may change its own network stack, nothing else's.
