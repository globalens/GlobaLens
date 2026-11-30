# Browser map fixtures

The five small geometries in `map.geojson` are invented. The country and region cover the synthetic city at 30° E, 20° N. Build `map.pmtiles` from that file with the project's pinned basemap tools.

```sh
tippecanoe -q -f -z0 -Z0 --no-tile-size-limit -o map.pmtiles map.geojson
```

`lens-feed/generate.py` uses the publisher and invented source rows to write the matching pointer, manifest and Arrow shards. Run it from the repository environment with `uv run python apps/web/e2e/fixtures/lens-feed/generate.py`. The browser server copies these small fixtures into a temporary directory for each run.
