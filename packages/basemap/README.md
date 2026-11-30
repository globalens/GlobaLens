# Phase 1 basemap

The Deep Field style uses the local Protomaps archive below zoom 7. OpenFreeMap supplies the deeper view. A failed OpenFreeMap source leaves the zoom-6 map available for closer views. A failed Protomaps source selects OpenFreeMap at every zoom. Both failing leaves the ocean background.

## Build locally

From the repository root, with Docker running:

```sh
mise exec -- pnpm --filter @globalens/basemap extract
```

This writes the two content-addressed PMTiles archives under `.data/cdn/`. The manifest, polygon codes and dropped-feature report go under `.data/basemap-build/`. For a new candidate, append `--newest`. To select a particular available Protomaps daily build, append `--protomaps YYYYMMDD.pmtiles`. Protomaps retains a rolling set of builds. Rebuilding an old pin requires its daily input to still exist. A different daily input creates a new candidate.

To reproduce a candidate, run the extract again with the same daily build and fresh `--out` and `--reports` directories. Compare the two manifests and archives. Generate the pins from the verified manifest:

```sh
mise exec -- node packages/basemap/build/pin.ts .data/basemap-build/manifest.json
```

The Actions build exercises the newest supported schema on package PRs, monthly and on manual dispatch. Scheduled and manual runs retain the candidate as a short-lived build artifact. Task 16 owns the production environment. After an approved publisher writes and verifies the immutable objects, a separate pin job can open the update PR. If that job uses the repository workflow token, the owner closes and reopens its PR to trigger CI as in the release workflow.

## Use in the globe

Register the PMTiles protocol with MapLibre before constructing the map. Pass `deepFieldStyle(pinnedUrls(dataPlaneBase))` as its style. The base URL ends in a slash and the server must support HTTP byte ranges. Start `watchBasemap(map)` on `style.load` so a failure before the first idle frame is handled. Stop the watch before replacing the style or removing the map. Render the map credits in compact and full views.

The geo source names its vector layers `countries` and `adm1`. Both use `promoteId: code`. Group area counts by `polygonCode(layer, gdeltCode)` before setting feature state. GDELT uses both RB and RI for Serbia and both join to RI. An unmatched area has no drawable polygon. Use `bench/geo_join.py` with the generated `codes.json` to measure misses.

[Build decision](../../docs/adr/0021-basemap-build-tools.md) · [Input versions and hashes](build/sources.json) · [Source credits](../../prov/sources.yml)
