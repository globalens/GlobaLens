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
- How clear a place may be depends on the room around it, never on the size of the window. `place-room.ts` estimates the distance from each place to the next one, from its neighbours within about 450 km. Under 2 pixels apart, one report is a faint speck, so Western Europe keeps its structure. From 7 pixels apart, one report is a clear dot. Zooming in gives every place more room. The price is that a single report in a dense region can't always be told from its neighbours until the visitor zooms in.
- A lonely village can therefore be brighter than a village with the same coverage in a crowd, and brighter than a somewhat busier one there. This is deliberate: a place that can't be seen says that nothing happened there, which is worse than a comparison across the world that is a little off. The room changes smoothly from place to place, and with the same room more reports always mean more light. So the order holds among neighbours, where people compare. The most covered places stay the largest lights.
- Towards the edge of the globe the ground is seen at a slant and places close up. The slant squeezes them in one direction only, so their room falls with its square root. Halos and crowded lights fade out, so a crowd at the edge doesn't outshine the middle. A lonely place there stays a clear dot, and fades only in the last degrees before the horizon, so that turning the globe brings it in smoothly.
- A window whose largest place has fewer than thirty reports keeps its lights small, so a quiet hour has no false capital.
- Overlapping lights use screen blending. They add up towards white and never past it, whatever order they are drawn in.
- Outside the ring, lights step back: crowded ones to under half strength, lonely ones only a little. Membership is the same chord test that the headline list uses.
- Country and region coverage stays a flat tint, softer than before, so an area never competes with a city.
- When the window changes, a place goes straight from its old light to its new one. Places that are only in one of the windows fade.

## Evidence

The first version measured crowding over the whole window. On the private day, lonely places in the Pacific and the Sahel then almost vanished, because Europe was busy. Measuring it near each place fixed that.

Unit tests walk the ramp over every amount of room and every count, and fail if any part of the light falls as reports rise ([light-ramp.test.ts](../../apps/web/src/globe/light-ramp.test.ts)). Others check that a crowd takes no room from a place far away, and that neighbours get nearly the same ([place-room.test.ts](../../apps/web/src/globe/place-room.test.ts)). A browser test measures the pixels of four synthetic places with 1, 10, 100 and 1,000 reports on the finished page ([city-lights.spec.ts](../../apps/web/e2e/city-lights.spec.ts)). In the same file, a village with one report must keep a contrast of 3:1 while 12,000 places crowd another part of the world, and that crowd must be dimmer at the edge of the globe than in the middle.

## Consequences

Brightness compares places inside one window, and most exactly among neighbours. It does not compare two windows: the brightest place of a quiet hour and of a busy day look alike, and the counts in the reader carry the difference. A click on a light opens one of that place's reports. The map key says that more reports mean a brighter light. Going back means restoring a dot per report in `lights.ts`.
