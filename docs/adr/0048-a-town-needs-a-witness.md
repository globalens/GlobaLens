# ADR-0048 · Put a headline at a town only when something speaks for the town

Status: proposed · 23 December 2026 · Phase 2 reader

All numbers here are (research). Square brackets hold the 95% interval.

## Context

GDELT lists every place name that it finds in a report, with its position in the text. We put the headline at the first town on that list. The outlet, the headline and the other places had no say.

We read 300 headlines of 10 November 2026 that stand for what the map shows. 73% were in the right state [68, 78]. The master plan asks for 85%. One in six was wrong in a way that a visitor notices. There are three kinds of mistakes:

- **GDELT misreads the name, and does so every time.** It draws Brooklyn about 210 km from where it is, takes the region Andalusia for one spot, finds a village in a person's name, and puts the Athens of an American paper in Greece.
- **A foreign town comes up once, far down in the text.** Nothing else in the report has to do with that country.
- **The report is about another place that it also names.** Only a reader of the report would see it.

The first two show in GDELT's record itself. The third does not.

## Prior

`STATUS.md` expected towns that share a name to be the main cause, and the outlet's own country to settle many of them. Both were wrong. Such names cause 25 of the 90 mistakes that we found, and places mentioned in passing cause 31. The outlet's country alone would cost more right headlines than wrong ones.

## Options considered

Of the 300 headlines, 74 were in the wrong state and 205 in the right one. We could not tell for the other 21.

| Option | Wrong ones dealt with, of 74 | Right ones lost, of 205 | What decides it |
|---|---|---|---|
| Leave it | 0 | 0 | One headline in six stays visibly wrong |
| Only towns in the country that the outlet usually writes about | 36 | 57 | Loses the foreign news that a world map is for |
| The biggest town of that name | 2 | 3 | Size says little about which town is meant |
| Only towns that the headline or the link names | 62 | 154 | Keeps a fifth of the map |
| Only towns in the first 500 characters | 37 | 48 | Loses more right headlines than wrong ones |
| A checked list of misread names | 12 | 0 | Safe, but does little |
| The list, a witness, and only the first 500 characters | 49 | 49 | 87% right, but a quarter of the right headlines leave. The answer if we ever want fewer and surer headlines |
| **The list, and one witness for the town** | **21** | **3** | People have to keep the list |
| A language model that reads each record | – | – | Costs money for every report, and can answer differently the next time |
| A bigger list of towns, such as GeoNames | – | – | A new dataset (CC BY 4.0). It knows Cambridge in Maryland, but would touch about 170 reports a day |

## Decision

The list, and one witness. The rule looks at one record at a time. It needs no network and no model, and the order of GDELT's list makes no difference. It is `select_primary` in `packages/gdelt/src/gdelt/location.py`.

1. **Take the first town in the text.** If our list knows that GDELT misreads the name, do what the list says: use the right spot, use only the state, or pass over a word that is no town and look at the next one.
   Some lines are only for outlets that usually write about one country. In American papers, Athens is the one in Georgia. Such a line gives way when the text names another place in Greece. If the text names American states but not Georgia, the headline gets the first state that it names.
2. **Ask for one witness.** The outlet's reports usually name that country, or the text names another place there, or the town comes in the first 250 characters. Washington and Brussels need no witness, because they stand for governments.
3. **No witness, no place.** The headline counts for the whole world and stands nowhere on the map.
4. **A report without a town** gets the first state that it names, and failing that the first country, as before.

Where two names start at the same character, the longer one counts: New Delhi before Delhi, West Virginia before Virginia.

**Two small tables** sit next to the code.

- `outlet_countries.tsv` holds the country that each of 11,284 outlets writes about most, compared with all outlets. It does not say where an outlet sits.
- `town_names.tsv` holds 271 lines, which people write. A name gets a line only if at least four in five of the headlines that we read under it belong elsewhere.
- `python -m gdelt.make_place_tables WEEK` counts the first table from a week of GDELT's files and checks the second against them. The same files always give the same tables. These come from 9 to 15 November 2026. No new dataset: the points come from GDELT and Natural Earth, which we already use and credit.
- The version of a table is a fingerprint of its file. Every facts file records both, so a saved day says which tables placed it.

**The page** said "Placed here by GDELT". That is not true for a headline that our list moved, so it now says "Placed here using GDELT data". "The report may only mention this place" stays. The sentences about countries and regions changed too: a report can now name a town and still have no place on the map.

**Two refinements** were tried on the labels.

- *If the town's name also exists in the outlet's own country, an early mention is not enough* (Warsaw in Missouri). Not kept. It fixed none of 740 labelled headlines and lost two right ones. Neither GDELT's week nor Natural Earth knows a Warsaw in Missouri.
- *Before a name goes to its well-known American namesake, look at the states in the text* (Cambridge in a report that names Maryland). Kept. In the 187 headlines of the day that it can touch, the right state rose from 28% to 56% of those that we could judge. The same idea broke right headlines in Spain and Mexico, so it is for American states only.

## Evidence

**The day that the rule was made on, 10 November.** Right state: from 73% to 80% [74, 84] in the 300 headlines, and from 54% to 71% [64, 77] in 200 more whose town name also exists elsewhere. This flatters the rule, because we knew these headlines.

**A clean test on another day.** We froze the rule, drew 100 headlines that it touches and 100 that it leaves alone from 36 files of 20 November, and labelled them before we looked at its answers. Weighted to the day:

| | Before | After |
|---|---|---|
| Right state | 72% [65, 80] | 79% [71, 87] |
| Right country | 93% | 97% [93, 100] |
| Wrong in a way that a visitor notices | 10.5% | 6.4% |

Of the 100 that it touches, 63 were in the wrong state. Now 13 of them are right, 42 have no place, 5 are still wrong, and for 3 we cannot tell. 34 were in the right state: 23 still are, and 11 lost their place.

A summit in Shenzhen filled that day, and GDELT draws Shenzhen in the wrong spot. That is 19 of the 100. Without them, 77% [66, 85] of the headlines that the rule touches were in the wrong state, about the same as on 10 November (79%).

**The labels are one reader's**, and that reader also wrote the rule. They come from the headline, the link, the outlet and GDELT's record. Nobody opened the articles.

**What changes on 10 November.** 145,115 headlines stood at towns, and now 132,824 do, 8.5% fewer. 89% stay where they are. Within 150 km, London loses 28% of its headlines, Paris 24%, Delhi 10%, Cairo 5% and Kyiv 1%. New York gains 4%, because Brooklyn comes back. Stories hold together: of those that several outlets carry, 92% stand at one spot, as before; 5% lose their place as a whole and 2% in part.

**Speed.** Parsing a file takes 0.9% more processor time (85.4 ms instead of 84.6, over 8 files). The Mac was busy, so this is a rough figure.

## Consequences

- Fewer headlines, and surer ones. We leave a headline out instead of showing it under its country, because the country is often what is wrong. Of the labelled headlines that left for want of a witness, GDELT's country was right for 34 and wrong for 81. In the clean test alone it was closer: right for 17 and wrong for 21.
- The bar of 85% is still missed, so the page must go on saying that a report may only mention the place.
- Late mentions are the next thing to look at. After the rule, towns in the first 500 characters are in the right state in 92% of cases on the second day [86, 98], and later ones in 38% [20, 58]. The list could show the early ones first, and no headline would have to leave.
- A place suffers when faraway outlets name it late and name nothing else there. On 10 November, 73 of the 768 headlines in the Gaza Strip lost their place. We read all of them: two were news from Gaza.
- The list ages, because names come and go with the news. Look at it whenever the tables are made from a new week. A missing line leaves a mistake as it is today.
- New tables place new reports only. The facts files say which tables they were made with.
- To undo the rule, let `select_primary` take the first town again. The facts keep every place that GDELT found, so a saved day can be placed again without GDELT.
