# ADR-0048 · Put a headline at a place only when something speaks for the place

Status: proposed · 23 December 2026 · Phase 2 reader

All numbers here are (research). Square brackets hold the 95% interval.

## Context

GDELT lists every place name that it finds in a report, with its position in the text. We put the headline at the first town on that list. The outlet, the headline and the other places had no say.

We read 300 headlines of 10 November 2026 that stand for what the map shows. 73% were in the right state [68, 78]. The master plan asks for 85%. One in six was wrong in a way that a visitor notices. There are three kinds of mistakes:

- **GDELT misreads the name, and does so every time.** It draws Brooklyn about 210 km from where it is, takes the region Andalusia for one spot, finds a village in a person's name, and puts the Athens of an American paper in Greece.
- **A foreign town comes up once, far down in the text.** Nothing else in the report has to do with that country.
- **The report is about another place that it also names.** Only a reader of the report would see it.

The first two show in GDELT's record itself. The third does not.

**States and countries had the same gap.** A report that names no town got the first state or country in its text, whatever spoke for it. On 10 November, 15,090 headlines stood under a country that nothing speaks for, and it was the wrong one in 32 of the 44 that a reader could judge. Some of these countries are only words. GDELT translates the Spanish *ante* (before) as "suede" and takes that for Sweden.

**A headline without a place is gone from the whole page**, not only from the map. It gets no row in the day's files, so the search cannot find it either.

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

For a report whose town has no witness, or that names no town:

| Option | What we saw on 10 November |
|---|---|
| Its first state or country, as before | Wrong in 32 of 44 where nothing speaks for the country |
| The country of the town that has no witness | Wrong for 81 of 115 labelled headlines |
| No place | Loses headlines whose country is clear: right in 29 of 35 |
| **The same witness for a state or a country** | Keeps those, and drops the others |

## Decision

The list, and one witness. The rule looks at one record at a time. It needs no network and no model, and the order of GDELT's list makes no difference. It is `select_primary` in `packages/gdelt/src/gdelt/location.py`.

1. **Take the first town in the text.** If our list knows that GDELT misreads the name, do what the list says: use the right spot, use only the state, or pass over a word that is no town and look at the next one.
   Some lines are only for outlets that usually write about one country. In American papers, Athens is the one in Georgia. Such a line gives way when the text names another place in Greece. If the text names American states but not Georgia, the headline gets the first state that it names.
   Some lines are only for reports in some languages. A line about GDELT's translation leaves English reports alone, because nobody translated them.
   Words that GDELT takes for a country count nowhere: not as a place, not as a witness, and not when we count what an outlet writes about.
2. **Ask for one witness.** The outlet's reports usually name that country, or the text names another place there, or the town comes in the first 250 characters. Washington and Brussels need no witness, because they stand for governments.
3. **Without such a town, take a state or a country, if it has a witness too.** The first state, or failing that the first country, counts if it comes in the first 250 characters. If it comes later, take the first one in the outlet's usual country, and failing that the first one that does come early. A town without a witness never passes on its own country.
4. **No witness, no place.** The headline stays in the day's counts, but the page and its search do not show it.

Where two names start at the same character, the longer one counts: New Delhi before Delhi, West Virginia before Virginia.

**Two small tables** sit next to the code.

- `outlet_countries.tsv` holds the country that each of 11,282 outlets writes about most, compared with all outlets. It does not say where an outlet sits.
- `town_names.tsv` holds 303 lines, which people write: 271 about towns, and 32 about words that GDELT takes for a country. A name gets a line only if at least four in five of the headlines that we read under it belong elsewhere.
- `python -m gdelt.make_place_tables WEEK` counts the first table from a week of GDELT's files and checks the second against them. The same files always give the same tables. These come from 9 to 15 November 2026. No new dataset: the points come from GDELT and Natural Earth, which we already use and credit.
- The version of a table is a fingerprint of its file. Every facts file records both, so a saved day says which tables placed it.

**The page** said "Placed here by GDELT". That is not true for a headline that our list moved, so it now says "Placed here using GDELT data". "The report may only mention this place" stays. The sentences about countries and regions changed too: a report can now name a town and still have no place on the map.

**Two refinements** for towns were tried on the labels.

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

**A second reader** judged the same 200 headlines without knowing the first answers, and gets nearly the same: 72% in the right state before and 78% after, where the first reader's labels give 73% and 79%. (These are counted a little differently from the table above.) The two agree on 97% of the 211 places that both could decide, with a kappa of 0.94. Of the 56 headlines that leave the map, the second reader finds 43 wrong and 9 right, the first 42 and 11. Both worked from the headline, the link, the outlet and GDELT's record. Nobody opened the articles.

The part about states and countries came after these labels. Scored on them once more at the end, the finished rule has the same share of right states. Of the 56 headlines that had lost their place, 34 now stand under a state or country, and it is the right one for 30.

**A blind check of the part about countries, on a third day.** That part was chosen on 10 November, so we tried it on 15 November, with an outlet table made from the other six days. We drew 60 headlines whose place it changes, 20 of each kind, and wrote down where each story is before we saw either answer. Beforehand we had also written down what would count as worse, and none of that happened.

| What the rule does | Reports that day | In the 20 that we read |
|---|---|---|
| Gives a headline without a place a state or country | 3,363 | 16 right, 2 wrong, 2 unclear |
| Moves a headline to another country | 2,286 | 15 better, 1 worse, 4 unclear or no different |
| Takes away a state or country that nothing speaks for | 8,970 | 9 were wrong, 8 were right, 3 unclear |

Weighted to the day, about 5,400 fewer headlines stand under a wrong country [3,300, 7,500]. Under the right one the number hardly changes: 800 more [−1,300, +2,800].

The last row is the weak one. On 10 November, 32 of 44 such headlines were wrong, on this day 9 of 17. So a good part of the headlines that vanish did stand in the right country, and nothing in GDELT's record tells them from the others. We drop them all, because a label may claim only what the evidence supports. The other choice is to keep the first state or country when none has a witness. On 10 November that would leave 15,684 more headlines on the page, and the wrong countries with them.

**What changes on 10 November**, for the 268,429 reports with a headline and a place name:

| | The first place in the text | A witness for towns only | The finished rule |
|---|---|---|---|
| At a town | 179,866 | 166,095 | 166,038 |
| Only in a state or country | 88,563 | 92,438 | 82,410 |
| Not on the page | 0 | 9,896 (3.7%) | 19,981 (7.4%) |

Counting a headline once for each spot, 145,115 stood at towns before and 132,767 do now, 8.5% fewer, and 89% stay where they are. Within 150 km of the city, London has 28% fewer, Paris 21%, Delhi 10% and Cairo 5%. Kyiv has as many as before, and New York 4% more, because Brooklyn comes back. Sweden falls from 2,269 reports placed only in the country to 450. Stories hold together: of those that several outlets carry, 92% stand at one spot, as before; 5% lose their town as a whole and 2% in part.

**Speed.** Parsing a file takes 0.9% more processor time (85.4 ms instead of 84.6, over 8 files). The Mac was busy, so this is a rough figure. It is from before the part about countries, and was not measured again.

## Consequences

- Fewer headlines, and surer ones. When a town has no witness, we do not show the headline under the town's country, because the country is often what is wrong. Of the labelled headlines that left for want of a witness, GDELT's country was right for 34 and wrong for 81. In the clean test alone it was closer: right for 17 and wrong for 21. Another state or country in the same text can still have a witness, and then the headline stands there.
- The bar of 85% is still missed, so the page must go on saying that a report may only mention the place.
- Late mentions stay the weak spot. After the rule, towns in the first 500 characters are in the right state in 92% of cases on the second day [86, 98], and later ones in 38% [20, 58]. Listing the early ones first was tried on the first ten rows of 30 places. The order picked on 15 of them gained 10 points there and none on the other 15, so it was not built.
- A place suffers when faraway outlets name it late and name nothing else there. On 10 November, 73 of the 768 headlines in the Gaza Strip leave it. We read all of them. Two were news from Gaza: one now has no place, and the other, a German aid group's statement, stands under Germany. Of the 73, 45 stand under another country, nearly always the one that the story is about, and none of them under Israel.
- Some countries stay wrong. "Congo" nearly always means the Democratic Republic, but a line about a country can only take it away. "Jordan" is mostly a first name and "Jersey" mostly New Jersey, but not for the outlets of those two places, so they have no line.
- The list ages, because names come and go with the news. Look at it whenever the tables are made from a new week. A missing line leaves a mistake as it is today.
- New tables place new reports only. The facts files say which tables they were made with.
- To undo the rule, let `select_primary` take the first town again. The facts keep every place that GDELT found, so a saved day can be placed again without GDELT.
