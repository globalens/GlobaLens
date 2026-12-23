# Can severity be measured? What counts as "scorable"

Written 21 December 2026, before any crisis list, hazard file or licence page was opened for this study. The commit history shows the order. If a rule turns out to be wrong, the change goes in a dated "Amendments" section at the end, with the result under the old rule beside it.

This is a data check for Phase 3. It is not the pivot gate. The gate has its own pre-registration (`docs/gates/p3-pivot.md`), and may adopt these rules or replace them.

## The question

Can severity be measured from data we may use and show, for enough of the crises that experts call neglected? The marks come from the master plan (§15, G1), as a share of all listed crises: 50% or more passes, 30% to 50% is narrow, under 30% fails.

## What the author knew beforehand

The author is a language model. It had read the master plan, and its training includes general knowledge of the regions that earlier lists named. It had not opened the newest lists or any of the data. Rules that could favour one outcome are therefore written as numbers below, and each has a sensitivity result.

## No look at news attention

Nothing here uses article counts, exposure or coverage. Both lists partly rest on media monitoring, so:

- CARE's text goes through a script that drops every sentence or cell about articles, media or coverage before anyone reads it.
- CARE's ranking follows article counts. Crises are written down in alphabetical order, and the rank is not recorded.
- ECHO's media-coverage indicator is not opened.

If a count is seen by accident, the report says so.

## The unit

- **A crisis** is one entry on the newest ECHO Forgotten Crisis Assessment or the newest CARE list of under-reported crises. An entry that covers several countries is still one crisis.
- **Deduplication.** A CARE country joins an ECHO entry when the country is one of that entry's places and the cause CARE names is the same or a consequence of it (for example, hunger caused by the conflict). Otherwise it stays separate. Shares without deduplication are reported too.
- **The window** is the 90 days to 21 December 2026: 22 September to 21 December.

## Kind

Each crisis gets one kind, from the list's own description of the listed places. It is the first cause that applies, in this order:

1. **Conflict:** the text names fighting or organised violence inside the listed places as a cause.
2. **Sudden:** it names an earthquake, cyclone, flood, eruption, wildfire or landslide.
3. **Chronic:** everything else, including drought, hunger, disease, collapsed services, and people who fled violence somewhere else.

"Sudden and conflict" are reported together, as G1 asks. Drought is chronic here, although GDACS issues drought alerts.

## Scorable

A crisis is **scorable** when at least one figure for it passes every test below at tier A or B.

| Test | Passes when |
|---|---|
| **Place** | The figure belongs to a footprint, a point, or an administrative unit no larger than 283,000 km². That is the smallest circle E mode draws (300 km radius). A national figure passes only for a country that small |
| **Harm** | It counts people affected (inside a hazard's footprint, displaced, in food crisis, in need) or people killed, and the harm is the one the list describes. A flood does not make a refugee crisis scorable |
| **Size** | At least 10,000 people affected, or at least 25 killed, over the listed places in the window |
| **Recent** | The period the figure describes overlaps the window, and it was published by 21 December 2026 |
| **Spread** | For an entry with several countries, figures exist for at least half of them |
| **Allowed** | We may show it and republish a number derived from it, commercially or not. If the terms are silent, unclear or non-commercial, the answer is no until the owner has permission in writing |
| **Seen** | This study saw the figure itself in a public file or on the source's page. A figure behind a token is "not verified" and does not count |

## Tiers

They follow §8 of the plan.

| Tier | What it takes |
|---|---|
| **A** | An instrument or model footprint laid over population at H3 resolution 8, or a count for a place at second administrative level or finer (UCDP location precision 1 to 3) |
| **B** | A count for a first-level unit (UCDP precision 4) or for a small country; a footprint approximated by a circle; or a projection whose period covers the window |
| **C** | A proxy: a national figure spread over population, a drought area standing in for hunger, a composite index, or a figure whose period ended up to 12 months before the window |
| **N** | Nothing measures it |

UCDP precision 5 to 7 (a vague area, the country, or international waters) never counts as a place.

**Sensor-only** means that no person or news report decides that the event happened, where it was or how large it was. A source whose events are entered from news reports is not a sensor, even when a model draws the footprint.

## What the report gives

1. **The headline share:** scorable crises over all listed crises, deduplicated.
2. The same share for sudden and conflict crises, for chronic crises, and with sensors only.
3. The share if permission were not a problem, so the owner can see what a letter could buy.
4. How many crises can be scored by people affected, by people killed, and by sensors, and how many by all three. G2 compares those three, so this is the `n` it would have.
5. **The main-harm share.** Deaths can make a conflict crisis scorable while its main harm is hunger or flight. For each crisis the report says whether the scorable figure measures the harm the list puts first. This does not change the headline.

**Sensitivity,** each changed alone: a window of 180 days; a size floor of 1 death or 1 person; first-level units only, with no small-country rule; any one country enough for an entry with several.

## Expected results

Written before looking, as the plan's decision-record template asks.

| Share | Expected |
|---|---|
| All listed crises | 35%, somewhere from 25% to 50% |
| Sudden and conflict | 70% |
| Chronic | 10% |
| Sensors only | 5% |

Expected reason: deaths from UCDP carry most of the scorable crises, and the hunger and displacement figures that would help are national, late or non-commercial.

## The trial on three events

Population laid under a source's own footprint should come close to the source's own count.

- **Choice.** From GDACS events in the window, take the one with the highest alert score in each of three kinds: earthquake, tropical cyclone, flood. It must have a published polygon, and its countries' population extracts must be under 100 MB together. If the top event fails that, take the next. Ties go to the newest. If a kind has no usable event, use volcano, then wildfire, then drought.
- **Method.** Count a hexagon when it overlaps the footprint, and again when its centre lies inside. Report both.
- **Reading.** Within 25% is close. Within a factor of two is usable at tier A with the difference stated. Beyond that, find out why before trusting either number.

## Amendments and notes

21 December 2026, after the data was read. No rule changed. Three readings the rules left open, and one slip:

- **A cause or a risk.** Some descriptions name floods or storms as something a country is exposed to, and not as something that happened to the listed people. Only the second kind sets the kind to "sudden". Under the other reading Bangladesh and Uganda would move from chronic to sudden; the headline share would not change.
- **Deaths in the window.** An event counts only when it began inside the window. Some UCDP records span months.
- **A fourth trial event.** GDACS gives no exposed count for floods, so the flood could be laid over population but not compared. A volcano was added to have a third comparison.
- **The slip.** CARE's order became visible in the report's table of contents while its text was being extracted. No article count was seen. The order is not recorded here and was not used.
