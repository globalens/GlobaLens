# Browser map fixtures

The five small geometries in `map.geojson` are invented. The country and region cover the synthetic city at 30° E, 20° N. Build `map.pmtiles` from that file with the project's pinned basemap tools.

```sh
tippecanoe -q -f -z0 -Z0 --no-tile-size-limit -o map.pmtiles map.geojson
```

`lens-feed/generate.py` uses the publisher and invented source rows to write the matching pointer, manifest and Arrow shards. Run it from the repository environment with `uv run python apps/web/e2e/fixtures/lens-feed/generate.py`. The browser server copies these small fixtures into a temporary directory for each run.

`dense-window/generate.py` writes 33,000 invented city reports through the publisher, enough for the Lens readout to prepare its outlet index in the meter worker. The browser server runs it into each run's temporary directory, so its shards are never committed. Tests select its pointer at `data/dense-window/now.json`.

`moving-list/generate.py` writes 60 invented headlines and a second pass with four newer reports, for the checks that a refresh does not move a list someone is reading. The browser server runs it into each run's temporary directory. Tests select `data/moving-list/first.json`, then `next.json`.

`script-conflict/generate.py` writes three invented headlines through the publisher, one of them an Arabic title in the English stream, for the check that a title's script can overrule its feed's language tag. Its objects are committed under `script-conflict/live/` and the browser server copies them next to the other fixtures'. Regenerate them with `uv run python apps/web/e2e/fixtures/script-conflict/generate.py`; the test selects `script-conflict/now.json`.
