# GlobaLens

GlobaLens 3.0 is a rebuild, from scratch, of a 2025 hackathon prototype: a live 3D globe of world news. Nothing is deployed yet.

- The plan: [docs/3.0/master-plan.md](docs/3.0/master-plan.md)
- The Phase 1 design note: [docs/design/p1.md](docs/design/p1.md)
- The prototype is kept at the tag `v1-hackathon`; what it contained is in [docs/retro/v1.md](docs/retro/v1.md)
- Working on it, as a person or an agent: start with [AGENTS.md](AGENTS.md), then [STATUS.md](STATUS.md)

## What's real

The local globe links to original headlines in the selected language. The measurements below cover local runs with frozen or captured GDELT data. The public seven-day soak and reference Android run are pending.

<!-- claims:begin -->

| Measure | Recorded value | Measurement conditions |
|---|---:|---|
| Globe SVG paint, p95 | [116 ms](metrics/ledger.jsonl#L50) | Real input · Cold desktop Chrome, M3 Pro, loopback |
| Globe SVG paint, p95 | [556 ms](metrics/ledger.jsonl#L58) | Real input · Cold phone viewport, 6× CPU throttle on M3 Pro, loopback |
| First linked headlines inserted, p95 | [920.8 ms](metrics/ledger.jsonl#L52) | Real input · Cold desktop Chrome, M3 Pro, loopback |
| First linked headlines inserted, p95 | [2,334.4 ms](metrics/ledger.jsonl#L60) | Real input · Cold phone viewport, 6× CPU throttle on M3 Pro, loopback |
| Mobile point window on first load | [1,085,223 bytes](metrics/ledger.jsonl#L8) | Real input · Frozen 14 Nov feed, local object sizes |
| Point updates, p95 | [50,306 bytes](metrics/ledger.jsonl#L9) | Real input · Frozen 14 Nov feed, local object sizes |
| Mean ingest and publication writes per stamp | [73.77 writes](metrics/ledger.jsonl#L6) | Real input · 20 Nov split-stream capture, hourly compaction excluded |

<!-- claims:end -->
