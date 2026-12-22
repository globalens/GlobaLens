# ADR-0032 · The Front Page reader

Accepted for Phase 2 on 3 December 2026.

## Decision

Place a full-width globe above a newspaper. Turning the globe changes the area in the newspaper heading. The heading shows the approximate radius so a city name can be read in the context of a wide view. A native source-language selector keeps the full language list accessible by touch or keyboard. The masthead contains a disclosure for feed age and delays.

On a laptop the newspaper places its lead beside the other headlines. On a phone it becomes a single column. The drawer opens far enough to show a complete headline and has larger reading positions. The original title remains the source link. Map and article selection both use the centre of the visible map.

## Comparison

The [working prototypes](../../lab/p2-reader/) ran the same reader and private frozen day, with the same Kyiv camera position. Independent reviewers tried the layouts on a laptop and a phone. They both chose Front Page.

| Direction | What the reviewers found |
| --- | --- |
| Atlas | The light news column was easy to scan on a laptop. The shallow phone drawer cut off the first headline. |
| Observatory | The floating dark panel gave the globe more prominence. On a phone it truncated the place and the title. |
| Front Page | Seeing complete headlines immediately helped explain the globe on a phone. The newspaper gave neighboring stories room on a laptop. The prototype clipped the planet on shorter screens and left too little space for the phone map key. |

The finished layout sizes the ring from the available map height on desktop, gives the key a larger disclosure target, and puts the language control in the newspaper. Long place names wrap. The grid keeps source order for keyboard and screen-reader navigation. The selected layout uses the existing CSS Grid, MapLibre, first-paint SVG and self-hosted typefaces. It adds no rendering service or runtime dependency.

## Evidence and tradeoffs

[The synthetic reader checks](../../apps/web/e2e/front-page.spec.ts) compare the rendered newspaper with committed image references and follow keyboard focus from language selection to the lead. [Map geometry](../../apps/web/e2e/first-paint.spec.ts) and [map-key layout](../../apps/web/e2e/credit-landmark.spec.ts) have separate checks. The frozen-day screenshots stay in the private review folder.

A broad geographic view can identify stories far from the named city. The radius belongs beside the name, and ranking should favor nearer reporting. Desktop users scroll the newspaper to reach later stories. On short phones a long headline can occupy the preview. The drawer control opens more space while retaining the same place and language.

## Note of 22 December 2026: one calm screen

The decision stands: the globe above the newspaper on a phone and a tablet. This note records what changed around it, and why.

- **Side by side from 16:10 up.** A window at least 1180 px wide, at least 16:10 in shape and taller than 500 px shows the globe on the left and the newspaper on the right. At 1440×789 the stacked layout clipped the planet or left room for one headline. The newspaper is one column on a laptop and two from 1536 px.
- **The map keeps three things:** the ring, one line of numbers and the zoom buttons. The map key, the coordinates, the radius under the ring and the row of credits moved into one sheet behind an "i" button. The radius stands in the newspaper's heading ("News within 110 km of London").
- **The map credit** stands on the map from the moment the map shows. It folds after seven seconds, or when the reader touches the map, and stays one tap away in the "i" sheet. The [OpenStreetMap Foundation's attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) allow this and name an "(i)" button as an example.
- **The Timeline stands along the lower edge of the map it controls,** at every size. The map above it gets smaller. It never covers the list.
- **The other pages** (Sources, Stats, Cost, Privacy) share the masthead, the paper and the type of the globe page. They are linked from the "i" sheet and from the end of the list.
- **Place names are never cut.** On a phone and a tablet the country stands on its own line below the town.

[The checks for these rules](../../apps/web/e2e/one-look.spec.ts) run at the phone and laptop sizes.
