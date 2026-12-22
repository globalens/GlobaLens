# Ingest memory on the local node stack

Run these commands at the repository root with a local Linux Docker engine or Docker Desktop, Compose v2 with `!override` support, and cgroup v2. The ZIP directory holds the private GKG fixture week. The benchmark selects its largest ZIP, the other files in its hour and the previous full hour. It computes a dataset digest from the selected ZIP names and SHA-256 hashes and requires both streams for all eight quarter-hours. The worker checks the ZIPs against the sizes and MD5s in the fixture listings.

```sh
arch=$(docker version --format '{{.Server.Arch}}')
export TAG="capacity-$(git rev-parse --short HEAD)"
docker buildx bake --load --set "*.platform=linux/$arch" postgres migrate worker
python3 bench/capacity/run.py /path/to/gkg-week --tag "$TAG"
```

`--workers 1` or `--workers 2` selects a profile. `--caps-mib POLL WORK PUBLISH` sets per-container RAM ceilings, with the work ceiling applied to each replica. The default lets each role grow to 1 GiB. Docker allows another RAM ceiling’s worth of swap per container by default. `--no-swap` keeps each RAM-plus-swap ceiling equal to its RAM ceiling. `--ledger metrics/ledger.jsonl` appends verified results. A failed role exits the benchmark with its diagnostic and a nonzero status.

Each profile creates a distinct internal Compose network, fresh database, local object-store volume and temporary credentials. It starts the #21 PostgreSQL and migration images and runs the #16 poller, tier-1 walk and singleton publisher in separate worker-image processes. A local callback supplies real listing checksums and ZIPs. An accelerated clock releases the first hour, advances across its compaction cut while the next hour becomes available, then seals the second hour. Polls and publish passes run more frequently than their service timers. The verifier checks each of the sixteen published ledger intervals, both sealed hours, all reachable object hashes and declared lengths, stream coverage and the committed manifest named by the final pointer. The runner removes its own containers and volumes on exit.

Only the poller, worker replicas and publisher are in the measured cgroup. An observer reads its parent’s `memory.peak` for the exact simultaneous high-water mark. It also records each container's lifetime peak and samples `memory.current`, `memory.stat` and swap roughly every 20 ms. Each stage includes the sum of the sampled current values, the sum after subtracting `inactive_file`, and the individual roles’ values at that stage’s largest sampled total. The output records the longest sampling gap and the time to read a sample. The parent and per-role `memory.events` expose reclaim at the limit and OOM kills. Docker’s CLI subtracts inactive file cache from its memory figure. [Linux cgroup v2 memory controller](https://docs.kernel.org/admin-guide/cgroup-v2.html#memory) · [Docker container statistics](https://docs.docker.com/reference/cli/docker/container/stats/)

The workload warms two hours in an empty store. The local filesystem’s page cache is charged to these cgroups. Image page cache can be shared between containers or already resident. Use the results alongside a full-window soak and the target architecture and storage backend when setting deployment limits.

## A restart over a full day

`run.py` warms two hours. A publisher that restarts rebuilds 24. `restart.py` writes a real day into a fresh ledger as published and sealed, then starts the three roles cold and together under the given limits: the publisher rebuilds the day while the worker loads the busiest hour that has a full day before it, and then compacts that hour. PostgreSQL runs under its own limit from the node's Compose file. The stores are the signed local HTTPS server described below.

```sh
mise run bench:restart -- /path/to/gkg-week --tag "$TAG" \
  --caps-mib 48 300 152 --lake-cache /path/outside/the/repository
```

The recorded value is the publisher's own kernel peak (`memory.peak`), and `detail.roles` has every container's peak, swap peak and events. If the kernel kills a role, the line counts the kill instead. The day's lake files are built once, outside the measurement, into `--lake-cache`. The clock is virtual and the store holds none of the day's public objects, so every one is written again: a real restart finds them there and sends fewer bytes, but builds them all the same. cloudflared is not run, because it has no tunnel here.

On 21 December 2026 the publisher from before the change was killed with no swap at 168 MiB. Keeping only one hour of objects did not save it. What did was making Arrow use the system allocator with one glibc arena (`apps/worker/Dockerfile`): Arrow's own allocator kept freed memory for each thread. At the node's limits the publisher then peaked at 119 MiB of 152 with no swap. The worker reaches its 300 MiB because the kernel fills it with file cache, and was never killed. The lines are in `metrics/ledger.jsonl` under `restart_`. The Mac was busy, so their times are not evidence.

## R2 client initialization

Build the worker image with the bucket-scoped R2 adapter and set `R2_IMAGE` to its local tag. From the checkout containing this benchmark, measure one fresh container per role and repetition. The shell loop mounts dummy files read-only. `--network none` keeps the container offline. The probe measures Linux RSS and cgroup counters before and after constructing each role’s two clients. Object reads, writes, retries and TLS buffers require a separate transfer benchmark.

```sh
dummy=$(mktemp -d)
chmod 755 "$dummy"
for bucket in raw lake cdn; do
  for field in access_key_id secret_access_key; do
    printf '%s' synthetic-local-placeholder > "$dummy/r2_${bucket}_${field}"
    chmod 444 "$dummy/r2_${bucket}_${field}"
  done
done
for role in work publish work publish work publish; do
  docker run --rm --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --mount "type=bind,src=$dummy,dst=/dummy,readonly" \
    --mount "type=bind,src=$PWD/bench/capacity/client_init.py,dst=/probe.py,readonly" \
    --entrypoint python "$R2_IMAGE" /probe.py "$role"
done
```

## Transfer-inclusive client memory

Build the same three local image tags with the bucket-scoped worker adapter included. Run the profile from an empty database and store, with one process per ingest role. Each invocation starts a separate disposable project. The second command replaces the worker and publisher Python processes after the first eight source intervals are published. They reopen their database sessions, pool and SDK clients before the second hour arrives. The container cgroups stay alive across this process restart so the kernel records the entire run. These commands use the node’s per-role RAM-plus-swap ceilings of 96, 600 and 304 MiB. Add `--no-swap` for a separate zero-swap control. A Docker-confirmed OOM with a matching kernel event yields an incomplete profile and a nonzero exit status.

```sh
python3 bench/capacity/run.py /path/to/gkg-week --tag "$TAG" --workers 1 --caps-mib 48 300 152 --transfer
python3 bench/capacity/run.py /path/to/gkg-week --tag "$TAG" --workers 1 --caps-mib 48 300 152 --transfer --restart-roles
```

The worker and publisher use the production SDK constructor, endpoint, signing, TLS checks and transport. A temporary self-signed certificate matches the synthetic account hostname. Docker resolves it to a local HTTPS object store on the internal benchmark network. Each role mounts only its own bucket credentials and the public certificate. The server, database and output verifier run outside the ingest cgroup. Receipts count request bodies and successful response bodies per role, bucket, method and status. They contain no object keys or payloads. The usual read-only verification follows the published pointer, checks its content hashes and compares the result with PostgreSQL. The storage service models whole-object behavior and conditional creates. Provider latency, rate limits and managed-storage behavior require their own evidence. For a network-free check of receipt validation, run `python3 -m unittest discover -s bench/capacity -p test_transfer.py`.

When testing a publisher with conditional pointer writes, set `GL_TEST_REQUIRE_POINTER_CAS=1` on the transfer or node-stack command. Both local origins then refuse a plain `now.json` PUT. Initial creation and replacement after restart must send the appropriate condition. The default still accepts older publishers for comparison. `deploy/tests/docker/test_pointer_fixtures.py` checks each local origin's signed create-only, stale-match and exact-match paths.
