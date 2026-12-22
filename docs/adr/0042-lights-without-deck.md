# ADR-0042: Draw the lights in a MapLibre layer of our own

Proposed · 21 December 2026 · Wave 1, track 1D · Globe and Lens · Replaces the deck.gl part of ADR-0023

## Context

[ADR-0023](0023-interleaved-web-globe.md) chose deck.gl for the lights because it could draw one constant-size dot for each of up to 300,000 reports without a projection of our own. [ADR-0041](0041-city-lights.md) changes what is drawn: one light per place, with a disc and a halo that both follow coverage. The interactive route was within one percent of its download budget, and deck.gl was its largest part after MapLibre.

## Prior

Expected before building: the download falls by about the size of deck.gl, the points drawn fall about tenfold, and the frame time does not rise. The projection was the open risk, because it was the reason for ADR-0023.

## Options considered

- **Keep deck.gl with grouped points.** A halo needs a second layer or a custom shader extension, and our horizon and Lens tests were already injected shader code. The download stays at its limit.
- **MapLibre's own circle layer.** No new code for drawing, but the Lens dims lights by exact membership at every camera step, which would mean writing a state for thousands of features on each frame.
- **A custom MapLibre layer.** MapLibre hands custom layers the shader code of its own projection, on the globe, on the flat map and between the two. ADR-0023 expected to maintain a second projection. That is no longer needed.

## Decision

Draw the lights in one custom MapLibre layer (`light-layer.ts`) and remove deck.gl from the site. Each place is one instance of a quad, drawn in a single call. Only uniforms change while the globe turns. The horizon, the globe-to-map change and the date line come from MapLibre's projection. A click searches the places on the CPU, which needs no second drawing pass.

## Evidence

- **Download.** The [size gate](../../apps/web/.size-limit.ts) counts what the interactive route loads after its first page. The same build went from 797 kB to 572 kB compressed, against a budget of 800 kB. The first page did not change.
- **Context loss.** When the browser drops the graphics context and restores it, deck.gl keeps a handle to the lost one and its lights stay dark. This layer uploads its buffers again. A browser test covers it.
- **Frame time.** Not measured yet. The computer was too busy for a timing to count. The new layer draws one instance per place, where the old one drew one per report.

## Consequences

The interactive route gains room for the later phases. We own a small shader and its buffers, and a MapLibre upgrade must recheck the shader interface it hands to custom layers. The browser tests draw through it on every change, including after a lost graphics context.

The plan names deck.gl for later layers: hexagons in Phase 3 and arcs in Phase 7. MapLibre can draw hexagons as polygons. Arcs are the trigger to look again: if they need more than one more small custom layer, compare the cost of bringing deck.gl back, loaded only with that feature.
