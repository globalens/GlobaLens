# ADR-0041: One light per place, as bright as its coverage

Proposed · 21 December 2026 · Wave 1, track 1D · Globe and Lens

## Context

The plan's rule is that light means attention (§4): a visitor should see where the news is before reading a word. The map drew one dot per report, all the same size. A thousand reports about one city lay exactly on top of each other and looked like one. Western Europe became a flat amber patch, and nothing on the globe said that a capital had more coverage than a village.

## Prior

Adding up the reports of each place should make the most covered places stand out at every size, and draw far fewer points. The risk was the opposite failure: a glow that looks good and hides small places, or washes out dense regions.

## Options considered

Each direction ran on the same private day, at phone, laptop and wide sizes, over dense regions (Western Europe, the US East Coast, India) and sparse ones (the Sahel, the Pacific).

| Direction | What it showed |
| --- | --- |
| City lights: a sharp disc with a halo, both growing with coverage | Capitals stand out and small towns stay visible as separate specks. Dense Europe keeps its structure. |
| Glow: soft light only, adding up like a satellite photograph | Beautiful over sparse regions. Western Europe merges into one cloud, and no city has an edge to click. |
| Beams: columns rising from the surface | Striking at the edge of the globe. In the middle, where the Lens is, a column points at the viewer, so the place being read looks smallest. |

## Decision

City lights. `light-ramp.ts` holds the only mapping from reports to light:

- A place's level is its share of the most covered place on a log scale, over all the reports in the window and the chosen language. The most covered place is always the brightest one.
- Size, opacity, halo and colour all rise with the level. The colours are the design system's attention ramp.
- From far away in a crowded window, one report is a faint speck. Closer in, or in a window with few places, it is a clear dot. Every place on screen follows the same rule at the same moment, so their order never changes.
- A window whose largest place has fewer than thirty reports keeps its lights small, so a quiet hour has no false capital.
- Overlapping lights use screen blending. They add up towards white and never past it, whatever order they are drawn in.
- Outside the ring, lights step back to under half strength. Membership is the same chord test that the headline list uses.
- Country and region coverage stays a flat tint, softer than before, so an area never competes with a city.
- When the window changes, a place goes straight from its old light to its new one. Places that are only in one of the windows fade.

## Evidence

Unit tests walk the ramp over every zoom, crowding and count, and fail if any part of the light falls as reports rise ([light-ramp.test.ts](../../apps/web/src/globe/light-ramp.test.ts)). A browser test measures the pixels of four synthetic places with 1, 10, 100 and 1,000 reports on the finished page ([city-lights.spec.ts](../../apps/web/e2e/city-lights.spec.ts)).

## Consequences

Brightness compares places inside one window. It does not compare two windows: the brightest place of a quiet hour and of a busy day look alike, and the counts in the reader carry the difference. A click on a light opens one of that place's reports. The map key says that more reports mean a brighter light. Going back means restoring a dot per report in `lights.ts`.
