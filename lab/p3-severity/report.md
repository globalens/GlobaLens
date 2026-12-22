# Can severity be measured honestly?

A data check for Phase 3, 21 December 2026. Every number here is *(research)*: read from a public file or page that day, or computed from one by the scripts in this folder. The rules were fixed first, in [`prereg.md`](prereg.md). News attention was not looked at.

## The answer

**Yes, for most listed crises, but not with the sources the plan names for Phase 3, and not with sensors.**

Of the 27 crises on the newest ECHO and CARE lists, **19 (70%)** have a figure for people affected or killed that is tied to a place, recent, large enough, and open to reuse. The plan's mark for a pass is 50%.

| Which figures are allowed | All 27 | Sudden and conflict (20) | Chronic (7) | Against the plan's marks |
|---|---|---|---|---|
| UCDP deaths, IPC hunger counts and UNHCR refugee counts | **19 (70%)** | 16 (80%) | 3 (43%) | Pass |
| The same without IPC, whose own terms page could not be read | 15 (56%) | 12 (60%) | 3 (43%) | Pass, narrowly |
| UCDP deaths alone, as Phase 3 is planned | 10 (37%) | 10 (50%) | 0 | Narrow |
| Sensors only | **0** | 0 | 0 | Fail |

Three limits belong beside the 70%:

- **It often measures a different harm.** In 11 of the 27 (41%) the figure measures the harm the list puts first. In Cameroon, for example, we can count deaths, while the list describes people driven from their homes. This is one reader's judgement.
- **UCDP counts deaths from news and other reports.** Where few reporters work, fewer deaths are recorded. Dividing attention by that number can hide the neglect Press E is meant to show.
- **Deaths, hunger and flight cannot be added together.** One is a count over 90 days; the others are people in that state now.

**Recommendation: build it, one harm at a time.** Show "people killed", "people in food crisis", "refugees" and "people inside the hazard's footprint" as separate measures, each with its date and source. Never sum them. Write "not measurable" where nothing passes. Bring IPC and UNHCR into Phase 3 beside UCDP and GDACS.

### Sources

Licences were read on 21 December 2026 at the linked page unless the cell says otherwise.

| Source | Measures | May we show and republish it? | How late | Use |
|---|---|---|---|---|
| [UCDP Candidate](https://ucdp.uu.se/downloads/) | Deaths, with a place precision | Yes, CC BY 4.0 with citation | 20 to 51 days | **Build.** The files need no token |
| [IPC areas, on HDX](https://data.humdata.org/dataset/global-acute-food-insecurity-country-data) | People in food crisis, by area | Labelled CC0 there; IPC's own site refused the request | File updated 15 December; some countries' analyses are years old | **Build,** once IPC confirms |
| [UNHCR data portal](https://data.unhcr.org/en/about) | Registered refugees by country, some by governorate or camp | Yes, CC BY 4.0 unless marked otherwise | About three weeks | **Build** |
| [Kontur Population](https://data.humdata.org/dataset/kontur-population-dataset) | People per hexagon | Yes, CC BY | Release of 1 December 2026 | **Build** |
| [GDACS](https://www.gdacs.org/About/termofuse.aspx) | Quake, cyclone, volcano footprints and people exposed | Unclear: asks for credit, says nothing on republishing | Near real time, by its own account | **Build,** and ask |
| [USGS ShakeMap and PAGER](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits) | People by strength of shaking | Yes, US public domain | Fast, but not timed here | **Bring forward from Phase 6** |
| [INFORM Severity](https://data.humdata.org/dataset/inform-global-crisis-severity-index) | A composite score per crisis | Yes, CC BY | Monthly | Check our results against it; never show it as a count |
| HDX HAPI | A copy of others' data | Differs by table | Varies | Skip: go to each source |
| IOM displacement tracking (DTM) | Displaced people by district | **No:** non-commercial, no republishing | Months | Ask |
| [IDMC displacement updates](https://www.internal-displacement.org/database/api-documentation/) | New displacement by event | Unclear: HDX says CC BY-IGO; other IDMC data is reported as non-commercial | Daily | Ask; the figures were not seen |
| ACLED, and HAPI's conflict table | Conflict events | **No** | | Stays out |

### What changes in the plan

1. **Phase 3 needs two more connectors:** IPC and UNHCR. Without them the share is 37%.
2. **G2 cannot run as written.** It compares crises that can be scored by affected, killed and sensors. That number is **0**. Six can be scored by both affected and killed. Rewrite G2 in the gate's own pre-registration, before anyone looks at attention.
3. **Sensor-only stays a layer, not a gate.** It covers earthquakes and cyclones, which in these 90 days were not the harm in any listed crisis.
4. **Kontur is current,** not a 2023 snapshot. **UCDP needs no token.**
5. **Country-only deaths must not be drawn at a point.** More than half of the deaths recorded for January to November 2026 have no better location than the country (87,397 of 164,238).
6. **GDACS floods and droughts are not footprints of harm.** Leave both out of severity.

### What only you can do

All of these are free. Steps are under [Permissions](#permissions-and-keys).

| Order | Ask | Why |
|---|---|---|
| 1 | IPC: confirm the CC0 label | Four crises (15 points) depend on it |
| 2 | GDACS: may we show and republish footprints and exposed counts? | The hazard layer rests on it |
| 3 | UNHCR: does CC BY cover figures credited jointly to governments? | Five crises use them |
| 4 | IDMC and IOM: permission to show displacement counts | Could add Libya, Mindanao and Venezuela |

You also need to decide: accept separate harms instead of one severity number, and accept the two new connectors.

## The crises

The tier is that of the best figure. A is a count at district level or finer, or a model footprint over population. B is a first-level unit, a small country, or a projection. The numbers and reasons are in [`crises.csv`](crises.csv); [`score.py`](score.py) turns them into every share above.

| Crisis | List | Kind | Figure in the window | Source | Tier |
|---|---|---|---|---|---|
| Afghanistan | ECHO | Conflict | 118 killed; 19.2 million in food crisis (projection) | UCDP, IPC | A |
| Bangladesh, Rohingya refugees | ECHO | Chronic | 1.18 million refugees in Cox's Bazar | UNHCR | A |
| Burundi | Both | Sudden | 2.2 million in food crisis (projection); 155,841 refugees | IPC, UNHCR | B |
| Cameroon | ECHO | Conflict | 66 killed | UCDP | A |
| Central African Republic | Both | Conflict | 30 killed; 1.9 million in food crisis | UCDP, IPC | A |
| Guatemala, El Salvador, Honduras | Both | Conflict | 5.1 million in food crisis in two of the three (projection) | IPC | B |
| Burkina Faso, Mali, Niger | ECHO | Conflict | 720 killed | UCDP | A |
| Colombia | ECHO | Conflict | 689 killed | UCDP | A |
| Haiti | ECHO | Conflict | 244 killed; 5.9 million in food crisis | UCDP, IPC | A |
| Iraq | ECHO | Conflict | 345,595 refugees and asylum seekers | UNHCR | B |
| Jordan, Syrian refugees | ECHO | Chronic | 309,371 refugees | UNHCR | B |
| Mozambique, Cabo Delgado | ECHO | Conflict | 119 killed; 483,710 in food crisis (projection) | UCDP, IPC | A |
| Somalia | ECHO | Conflict | 617 killed; 5.3 million in food crisis (projection) | UCDP, IPC | A |
| South Sudan | ECHO | Conflict | 155 killed | UCDP | A |
| Uganda, refugees | ECHO | Chronic | 2.08 million refugees; 2.9 million in food crisis | UNHCR, IPC | A |
| Yemen | ECHO | Conflict | 2,617 killed; 5.4 million in food crisis (projection) | UCDP, IPC | A |
| Madagascar | CARE | Sudden | 3.7 million in food crisis (projection) | IPC | B |
| Malawi | CARE | Sudden | 2.6 million in food crisis (projection) | IPC | B |
| Zambia | CARE | Sudden | 1.3 million in food crisis (projection) | IPC | B |
| Algeria, Sahrawi refugees | ECHO | Chronic | No dated count found for the camps | | Not measurable |
| Libya | ECHO | Conflict | 3 killed; refugee count is national only | | Not measurable |
| Philippines, Mindanao | ECHO | Conflict | 11 killed, under the floor of 25 | | Not measurable |
| Venezuela | ECHO | Sudden | 15 killed; earthquakes fall before the window | | Not measurable |
| Angola | CARE | Chronic | Last IPC analysis is from 2021 | | Not measurable |
| Namibia | CARE | Chronic | IPC figures end in June 2026 | | Not measurable |
| North Korea | CARE | Sudden | Nothing found | | Not measurable |
| Zimbabwe | CARE | Chronic | Not in IPC's file | | Not measurable |

Lists: [ECHO's Forgotten Crisis Assessment for 2026](https://civil-protection-humanitarian-aid.ec.europa.eu/what/humanitarian-aid/needs-assessment/forgotten-crises_en) (20 entries) and [CARE's Crisis Report](https://www.care.org/wp-content/uploads/2026/02/CARE-Crisis-Report_English_Final.pdf) (10). Three of CARE's countries join an ECHO entry. Counting all 30 entries separately gives 22 (73%).

UCDP deaths are its best estimates, for events that began in the window and are located to a first-level unit or better. They run to 30 November; December is not published yet.

### How firm the share is

| One change at a time | Share |
|---|---|
| As registered | 19 of 27 (70%) |
| Window of 180 days | 22 (81%): Namibia, Mindanao and Venezuela come in |
| Floor of one person or one death | 22 (81%) |
| No national counts, even for small countries | 18 (67%) |
| Any one country enough for a regional entry | 19 (70%) |
| Hunger caused by weather treated as chronic | 19 (70%) overall; sudden and conflict 13 of 16 (81%), chronic 6 of 11 (55%) |

**What permission could buy.** No figure was seen that fails on licence alone, so the measured share with permission is the same 70%. IDMC and IOM might add up to three crises. That is a guess, because their figures were not seen.

**What was expected.** The registered guess was 35% overall, 70% for sudden and conflict, 10% for chronic and 5% for sensors. The guess for chronic was wrong because hunger and refugee counts turned out to be more local and more open than expected. The guess for UCDP alone, that it carries most of the scorable crises, was close: 10 of 19.

**The 180-day result shows what sensors can do.** On 24 June 2026 two strong earthquakes struck Venezuela, and one struck Colombia on 10 August. USGS estimates that about 7.5 million people in Venezuela (the larger earthquake) and 7.1 million in Colombia felt shaking of intensity VII or more. A sensor measured both within the longer window.

## The trial: footprints over population

For each event, Kontur's hexagons were laid under the source's own polygon with [`footprint.py`](footprint.py).

| Event | Footprint | Ours: centre inside | Ours: any overlap | Source's count | Reading |
|---|---|---|---|---|---|
| Earthquake, eastern Türkiye, 19 December (M5.8) | Intensity VII and up | 23,574 | 27,059 | GDACS 53,552; USGS 44,344 | About half |
| Cyclone Polo, Mexico, 21 to 30 September | Winds of 120 km/h and up | 215,549 | 216,085 | 246,229 | Close (12% under) |
| The same | Winds of 60 km/h and up | 2,038,497 | 2,041,405 | 2,097,903 | Close (3% under) |
| Flood, Italy, 17 to 21 December | "Affected area", about 15 km² | 1,353 | 1,793 | None given | Cannot be compared |
| Kanlaon volcano, Philippines, 10 October (added) | 30 km circle | 871,769 | 918,953 | 905,008 | Close (within 4%) |

- **Large footprints agree. Small ones do not.** The Türkiye footprint covers about 300 km² of thinly settled land, where population maps differ most. Widening it by 4 km only raises our count to 34,355, so the edge does not explain the gap. The likely cause is different population maps; that was not proved.
- **A label trap.** GDACS draws contours at every half step. Its count for "VII" appears to start at the 6.5 contour. Starting at the one labelled 7 gives 15,341, under a third of its figure.
- **First estimates move a lot.** For this earthquake GDACS went from 10,245 to 53,552 people; for one in Panama on 9 October, from 43,367 to 468,512. Store every version and say which one is shown.
- **Counting by overlap or by centre** changes a large footprint by under 6%, and small ones by 15% to 33%. Show the overlap count, and give the other as the range.

The events were chosen by the registered rule. India and China were passed over because their population files are 189 MB and 266 MB.

## Notes on each source

**UCDP.** Monthly files appear around the 20th for the month before. Old releases back to at least December 2024 are still online, so what was known on a past date can be rebuilt. Files are 2 to 13 MB. Watch for:

- 5,671 of 13,420 deaths recorded for October, and 4,215 of 10,809 for November, have only a country as their place. Most come from monthly summaries for Ukraine.
- 54 of 21,230 records have a low estimate above the high one, and in 78 the best estimate lies outside its own range.
- Gaza and the West Bank are filed under the country name "Israel". Use the first-level unit, and choose the label on the map with care.
- The files contain news headlines. Drop those columns on arrival.

**IPC.** Counts of people in phase 3 (crisis) or worse for named areas, now and in projection. 25 of its 50 countries have a period that overlaps the window. An area missing from the file has not been analysed; it is not free of hunger. Projections are forecasts and must say so. Governments take part in the analyses, and some countries are years out of date. The West African equivalent (Cadre Harmonisé) had no period in the window.

**UNHCR.** Counts people who are registered, which is neither everyone who fled nor always still present. Detail varies: Iraq has governorates and camps, Libya only a national figure.

**Kontur.** Country files come from Kontur's own storage, 3 to 266 MB. The world file is 2.6 GB. Six releases since 2020 are listed, so the population of a past date can be used.

**GDACS.** No key. Asking for all hazards together silently dropped six orange drought alerts; ask for each kind alone and check the total against its `statistic` endpoint. In the window it listed 4,345 events, of which 4 red and 17 orange. Every earlier estimate is kept as an "episode". Its [page on floods](https://www.gdacs.org/Knowledge/models_fl.aspx) says they rest mainly on authorities, media and scientific bodies and not on automatic methods, although the event record names GloFAS as the source. So floods are not sensor data. Drought areas ran to over 1.7 million km² and say nothing about who is hungry. It also has news endpoints: never call them.

**USGS.** Public domain, no key. Each event keeps its products, including people exposed at each intensity.

**For later phases.**

| Source | Finding |
|---|---|
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/api/map_key/) | Fires as points. The 24-hour world file (8 MB) downloads without a key and had been updated within the hour. A key needs only an email address. NASA's page on data use refused the request, so its terms are not verified |
| [NASA EONET](https://eonet.gsfc.nasa.gov/docs/v3) | Works without a key. It lists prescribed burns and icebergs beside disasters. Use it for context, never for severity |
| [GloFAS](https://ewds.climate.copernicus.eu/datasets/cems-glofas-forecast) and [Global Flood Monitoring](https://extwiki.eodc.eu/en/GFM) | The best route to real flood footprints. GloFAS's licence allows copying, adapting and passing on with credit. Global Flood Monitoring maps floods from radar satellites; its terms were not read. Neither was tried on data |
| [ReliefWeb](https://apidoc.reliefweb.int/) | Every call needs an approved app name. Reports belong to their authors. It is a register of disasters, not a measure |
| [WorldPop](https://www.worldpop.org/faq/) and [GHS-POP](https://human-settlement.emergency.copernicus.eu/download.php) | Open with credit (WorldPop CC BY 4.0). Good for checking Kontur in thinly settled places |
| [WHO data](https://www.who.int/about/policies/publishing/data-policy/terms-and-conditions) | For public health purposes only, with no changes to the data without permission. Keep out |
| [GWIS burnt areas](https://gwis.jrc.ec.europa.eu/about-gwis/data-license) | CC BY 4.0. An alternative to FIRMS that gives areas |
| FEWS NET | Public API, national ranges only for population. Tier C |
| UN people-in-need figures for 2026 | National only on HAPI. Tier C, except in a small country such as Haiti |

## Slow crises: the options

| Option | What it lets us say | How it could be wrong |
|---|---|---|
| **IPC area counts** | "About 2.6 million people here were projected to be in food crisis, October to March" | Projections; uneven coverage; a blank looks like no hunger |
| **UNHCR counts** | "309,371 registered Syrian refugees live in Jordan" | Registered is not the same as present; often national; misses people displaced at home |
| People in need | "21.9 million need aid" | National; set within aid appeals; spreading it over a map invents detail |
| INFORM Severity | "Rated very high" | A score, not people; built from the other sources |
| Drought area | "It was dry here" | Dry is not hungry |
| Not measurable | "We have no figure for this crisis" | Nothing, if it is easy to see |

**Recommended:** IPC for hunger and UNHCR for refugees, each under its own name, and "not measurable" for the rest. Collapsed services and displacement inside a country stay "not measurable" until IDMC or IOM agree.

On the globe, "not measurable" needs its own visible mark. A blank would read as "nothing is wrong here".

## Permissions and keys

Nothing was requested, and no account was opened. All are free. Waiting times are given only where the source states one.

| What | How | They ask for | Wait |
|---|---|---|---|
| IPC licence | Open its terms page in a browser, then write: does the CC0 label on HDX hold for the area files, including public display and derived numbers? | Use and address of the site | Not stated |
| GDACS permission | [Contact form](https://www.gdacs.org/About/contactus.aspx) | Use, credit line, whether data is republished | Not stated |
| UNHCR confirmation | Through the data portal's contact page | The figures and the credit line | Not stated |
| IDMC client id and licence | Through its [API page](https://www.internal-displacement.org/database/api-documentation/) | Use; ask plainly about commercial reuse and republishing | Not stated |
| IOM DTM permission | Write to the DTM team | Countries, level of detail, public display | Not stated |
| ReliefWeb app name (Phase 5) | Short form on its [API page](https://apidoc.reliefweb.int/) | A specific name and the purpose | Reviewed by hand; not stated |
| FIRMS key (Phase 6) | [Key page](https://firms.modaps.eosdis.nasa.gov/api/map_key/) | An email address | Sent by email |
| UCDP token (optional) | Email the maintainer named in its [API page](https://ucdp.uu.se/apidocs/) | Name, affiliation (independent is accepted), role, project | 3 to 5 working days |
| HAPI identifier (not needed) | Its [guide](https://hdx-hapi.readthedocs.io/en/latest/getting-started/) | App name and email address | Immediate |

## Not verified

- IPC's own terms, ReliefWeb's terms and NASA's data-use page: each site refused or challenged the request. They were not pushed.
- IDMC's figures: HDX began to ask for a browser check partway through. No figure from it is used.
- The evidence that some IDMC data is non-commercial comes from a [third-party catalogue](https://ifrcgo.org/monty-stac-extension/model/sources/IDMC/) seen in a search result.
- Why GDACS and USGS count about twice as many people as Kontur near the Türkiye earthquake.
- Whether today's lists would score the same in another 90 days. This is one window.
- Kind and main harm were judged by one reader.

## Credits

UCDP Candidate Events Dataset: Hegre, Croicu, Eck and Högbladh (2020). Kontur Population, Kontur. IPC Global Partnership. UNHCR Operational Data Portal. Global Disaster Alert and Coordination System, GDACS. US Geological Survey.
