# ADR-0021. Build the basemap and admin polygons as PMTiles

Proposed · 30 November 2026 · Phase 1, task 18

## Context

The globe needs a self-hosted low-zoom basemap and two polygon layers whose IDs join to the GDELT area counts. The layers must work on a static site, keep map credits visible, and keep country-level counts off the point layer. The owner approved tippecanoe for polygons and a spare style at deeper zooms in [PR 23](https://github.com/globalens/GlobaLens/pull/23).

## Prior

A zoom-limited extract should require much less transfer than downloading an entire planet. Fixing the Natural Earth input, compiler image, build architecture and source ordering should make the polygon archive reproducible. An alias in an article's location code should join to the same polygon as its canonical code.

## Options

- The Protomaps CLI can extract the required zooms directly with HTTP ranges. Tippecanoe writes named vector layers directly to PMTiles. Both run at build time. [Protomaps downloads](https://docs.protomaps.com/basemaps/downloads) · [tippecanoe](https://github.com/felt/tippecanoe)
- Shipping the polygons as GeoJSON would simplify the build at the cost of downloading and parsing all geometry in the browser. A full planet import would add storage and processing for roads, places and other details the Phase 1 frames omit.
- OpenFreeMap offers a public tile service and separate downloadable datasets. Using the public endpoint for deeper views avoids a second planet build. If availability or usage warrants hosting deeper zooms, revisit the existing Phase 8 trigger. [OpenFreeMap](https://openfreemap.org/) · [terms](https://openfreemap.org/tos/)

## Decision

Extract zooms 0–6 with go-pmtiles 1.31.2. Generate the admin archive with tippecanoe 2.79.0 from the pinned Natural Earth release. Use linux/amd64 to generate the canonical bytes on every host. The build image targets both amd64 and arm64. Neither production node needs the image. The Dockerfile pins both image digests and checks the source tarball digest. Its buildpack-deps digest entered the draft within the normal seven-day cooldown. An update must go through review.

Use the Protomaps style below zoom 7 and the OpenMapTiles style at higher zooms, with an overzoom fallback. Supply the credits explicitly from the source registry. Content SHA-256 determines both object names. The browser receives each new pair through reviewed pins.

## Evidence

Two clean extractions from the same Protomaps daily build and pinned Natural Earth inputs produced byte-identical archives. Both passed `pmtiles verify`. The source versions and complete digests are in [pins.json](../../packages/basemap/pins.json). Geometry tests check Serbia's two incoming codes, Svalbard and missing alias targets. Use the private week and [the join benchmark](../../bench/geo_join.py) to measure actual coverage. A code without a polygon remains a missing wash.

## Consequences

Daily builds rotate upstream. Preserve the exact reviewed extracts when task 16 publishes them. An expired upstream archive requires retrieving the preserved extract or generating a new candidate and reviewing the new pins. Rollback restores the preceding pins while their content keys remain available. R2 publication, delivery checks against its range endpoint, and the deployed globe integration are separate acceptance steps.
