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
