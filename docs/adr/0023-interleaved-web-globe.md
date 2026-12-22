# ADR-0023: Render the globe with MapLibre and interleaved deck.gl

Proposed · 30 November 2026 · Phase 1 · Globe and Lens

[ADR-0042](0042-lights-without-deck.md) replaces the deck.gl part of this decision: the lights are drawn by one MapLibre custom layer. The rest stands.

## Context

The globe needs constant-screen-size lights, a spherical lens query, country-level washes, and one first-party asset pipeline. No renderer may delay the SVG first paint. MapLibre and deck.gl have already been exercised together in the [Phase 1 render spike](../../lab/p1-render/prereg.md).

## Prior and alternatives

MapLibre with a custom WebGL layer would avoid deck.gl, at the cost of maintaining a second projection implementation and a second GPU buffer lifecycle. CesiumJS is valuable for terrain and 3-D tiles. Phase 1 uses vector tiles and surface observations. MapLibre alone can draw feature-state polygons, but generating GeoJSON for every new point on camera movement would duplicate the typed Arrow buffer work.

## Decision

Use the versions from the accepted browser spike, MapLibre GL JS 6.18.0 and deck.gl 9.4.1, and PMTiles 4.5.0 for the project's pinned archives. Load these modules after the first-paint SVG. Serve the matching MapLibre worker from the static export with its version in the filename. Use MapLibre's projection and navigation for the map and deck.gl's interleaved surface layer for lights. Retain the SVG and headline list on devices without WebGL2.

The decoded float32 unit-vector buffer drives both CPU selection and GPU highlighting. The shader uses the spike's horizon rejection. The title reader and point decoder load lazily so a map failure still leaves an accessible list.

## Evidence

The [camera and rendered-pixel checks](../../apps/web/e2e/globe.spec.ts) exercise the static export. The [size gate](../../apps/web/.size-limit.ts) counts the initial route separately from the remaining chunks and first-party worker. The [phase design note](../design/p1.md) records the desktop spike decision and the remaining physical-phone release gate.

## Consequences

The runtime is entirely static and adds no paid service. Map and worker versions must move together and the real-device render gate applies after upgrades. Removing the interactive mount leaves the existing SVG first paint. No alternate rendering engine needs to ship with it.

[MapLibre worker configuration](https://maplibre.org/maplibre-gl-js/docs/API/functions/setWorkerUrl/) · [deck.gl interleaving](https://deck.gl/docs/developer-guide/base-maps/using-with-maplibre) · [PMTiles for MapLibre](https://docs.protomaps.com/pmtiles/maplibre)
