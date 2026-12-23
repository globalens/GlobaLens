import { expect, test } from "vitest";
import type { CityTitle } from "@globalens/lens/title-table";
import { LANGS } from "@globalens/ui";
import {localityMatcher} from "./locality";
import { StoryGroups } from "./story-groups";

function story(key: number, title: string, outlet = "one.example", extra: Partial<CityTitle> = {}): CityTitle {
  return {key, iv: 100, lang: 1, t: key, title, url: null, outlet, hash: String(key), ...extra};
}

test("a syndicated lead reflects distinct outlets and languages, with no duplicate identity", () => {
  const news = new StoryGroups();
  const title = "Transit workers reopen the river crossing after weekend repairs";
  const first = story(1, title);
  news.add(first);
  news.add(first);
  news.add(story(2, title + " | Regional Post", "two.example"));
  news.add(story(3, "A later individual dispatch"));
  const rows = news.ranked();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({key:2, copies:1, outlets:2, languages:[1]});
});

test("separate reports with changed numbers or polarity and short generic headlines stay distinct", () => {
  const news = new StoryGroups();
  for (const [i,title] of [
    "Council decides to open the river crossing for 25 days",
    "Council decides to open the river crossing for 26 days",
    "Council decides not to open the river crossing for 25 days",
    "Morning briefing", "Morning briefing",
  ].entries()) news.add(story(i, title));
  expect(news.ranked()).toHaveLength(5);
});

test("the same article URL in two languages is one group, but homepage links are ambiguous", () => {
  const news = new StoryGroups();
  news.add(story(1, "Synthetic report", "one.example", {url:"https://one.example/report/18?utm_medium=feed"}));
  news.add(story(2, "Rapport fictif", "one.example", {url:"https://one.example/report/18#top",lang:2}));
  news.add(story(3, "First update", "one.example", {url:"https://one.example/"}));
  news.add(story(4, "Next update", "one.example", {url:"https://one.example/"}));
  expect(news.ranked()).toHaveLength(3);
  expect(news.ranked().find(r => r.copies)).toMatchObject({languages:[1,2],copies:1});
});

test("each named publisher keeps its newest usable original without changing the counts", () => {
  const news = new StoryGroups();
  const original = "Bridge reopens after repairs";
  news.add(story(3,original,"one.example",{hash:"same",lang:0,url:"https://one.example/article?utm_medium=feed#section"}));
  news.add(story(2,original,"one.example",{hash:"same",url:"https://one.example/older"}));
  news.add(story(4,original,"one.example",{hash:"same",url:"https://one.example/"}));
  news.add(story(5,"افتتاح الجسر بعد الإصلاحات","two.example",{hash:"same",lang:LANGS.findIndex(lang => lang.tag === "ar"),url:"http://two.example/story"}));
  news.add(story(6,original,"bad.example",{hash:"same",url:"https://bad.example@elsewhere.example/story"}));
  expect(news.ranked()[0]).toMatchObject({outlets:3,copies:4});
  expect(news.ranked()[0]?.byOutlet).toEqual([
    {outlet:"one.example",count:3,firstAt:120_000,original:{href:"https://one.example/article?utm_medium=feed#section",title:original,lang:"en"}},
    {outlet:"two.example",count:1,firstAt:300_000,original:{href:"http://two.example/story",title:"افتتاح الجسر بعد الإصلاحات",lang:"ar"}},
    {outlet:"bad.example",count:1,firstAt:360_000},
  ]);
});

test("a local story leads wider regional coverage, even with more distant outlets", () => {
  const news = new StoryGroups();
  news.add(story(1,"Bridge reopens"), 0);
  news.add(story(2,"Distant weather update", "two.example"), 2);
  news.add(story(3,"The weather update", "three.example", {hash:"2"}), 2);
  expect(news.ranked().map(r => r.key)).toEqual([1,3]);
});

test("a syndicated headline can insert a short description without becoming a second story", () => {
  const news = new StoryGroups();
  news.add(story(1,"City ferry resumes service after inspectors approve the winter timetable"));
  news.add(story(2,"City ferry on the northern route resumes service after inspectors approve the winter timetable"));
  news.add(story(3,"City ferry may resume service after inspectors approve the winter timetable"));
  expect(news.ranked()).toHaveLength(2);
  expect(news.ranked().find(r => r.key === 2)?.copies).toBe(1);
  expect(news.ranked().find(r => r.key === 3)?.copies).toBe(0);
});

test("an approved English gloss can match a complete, distinctive English original", () => {
  const news = new StoryGroups();
  const title = "Forest crews reopen the northern trail after winter repairs";
  news.add(story(1,title,"one.example",{lang:0}));
  news.add(story(2,"Una noticia de prueba","dos.example",{lang:2,gloss:{text:title,model:"test",rough:false,source:"mt"}}));
  news.add(story(3,"Otra noticia de prueba","tres.example",{lang:3,gloss:{text:title,model:"test",rough:true,source:"mt"}}));
  expect(news.ranked().map(r => r.languages)).toEqual([[0,2],[3]]);
});

test("a geographic title or approved gloss leads its band without admitting or changing any groups", () => {
  const news = new StoryGroups();
  const gloss = {text:"Road reopens in Tokyo",model:"test",source:"mt" as const,rough:false};
  news.add(story(1, "First report", "one.example", {gloss}), 0, 3);
  news.add(story(2, "Second report", "two.example", {gloss:{...gloss,rough:true}}), 0, 0);
  news.add(story(3, "Third report", "tokyo.example"), 0, 0);
  news.add(story(4, "Power cut in Tokyo"), 1, 80);
  const rows = news.ranked(text => text.includes("in Tokyo"));
  expect(rows.map(r => r.key)).toEqual([1,3,2,4]);
  expect(rows.map(r => r.hash).sort()).toEqual(news.ranked().map(r => r.hash).sort());
});

const bulletin = "Harbour gardeners restore six beds beside lighthouse";
const bulletinPath = "/2026/04/09/harbour-gardeners-restore-six-beds-beside-lighthouse/";
function editionCopy(key:number, host:string, masthead:string, extra:Partial<CityTitle> = {}) {
  return story(key,bulletin + " – " + masthead,host,{lang:0,t:325,iv:90,url:"https://" + host + bulletinPath,...extra});
}

test("identical syndicated headlines with publisher mastheads share one row and preserve each original", () => {
  const groups = new StoryGroups();
  groups.add(editionCopy(3,"rbpost.example","River Bend Post"),1,81);
  groups.add(editionCopy(1,"hazelweekly.example","Hazel Weekly"),0,0);
  groups.add(editionCopy(4,"ember-herald.example","Ember Herald"),0,1);
  const [row] = groups.ranked();
  expect(groups.size).toBe(1);
  expect(row).toMatchObject({key:4,copies:2,outlets:3,languages:[0],distanceKm:1});
  expect(row?.byOutlet?.map(x => x.original?.href).sort()).toEqual(
    ["ember-herald.example","hazelweekly.example","rbpost.example"].map(host => "https://" + host + bulletinPath));
});

test.each([
  ["a different language", {lang:2}],
  ["a mismatched outlet", {outlet:"other.example"}],
  ["a qualifier in the suffix", {title:bulletin + " – Hazel Weekly denies report"}],
  ["a geographic suffix", {title:bulletin + " – Bracken Valley"}],
  ["negation", {title:bulletin.replace("restore","cannot restore") + " – Hazel Weekly"}],
  ["a different quantity", {title:bulletin.replace("six","seven") + " – Hazel Weekly"}],
  ["a different time", {title:bulletin + " tomorrow – Hazel Weekly"}],
  ["a different event", {title:bulletin.replace("restore","inspect") + " – Hazel Weekly"}],
] as const)("syndication preserves %s",(_,change) => {
  const groups = new StoryGroups();
  groups.add(editionCopy(1,"rbpost.example","River Bend Post"));
  groups.add(editionCopy(2,"hazelweekly.example","Hazel Weekly",change));
  expect(groups.size).toBe(2);
});

const chained = "Rowing club unveils a new boathouse beside the northern harbour";
test("a radio chain's story is one row, whatever each station writes behind it", () => {
  const groups = new StoryGroups();
  [["wzqx.example",""],["wzqx.example"," – 97.9 WZQX"],["kqzz.example"," – KQZZ News, Weather, Talk"],["98kqd.example"," – 98KQD – Your Town's Rock Station"],
    ["mix929.example"," | Mix 92.9 | Your Life, Your Music"],["wdqv.example"," – Classic Rock 97.1 The Drive – WDQV Springfield"],
    ["1065thearch.example"," – 106.5 The Arch"],["kslq.example"," – 100.7 FM – KSLQ – Classic Rock"],["alt933.example"," – ALT 93.3"],["kq95.example"," – KQ95 94.5"]]
    .forEach(([outlet,signed],i) => groups.add(story(i + 1,chained + signed,outlet,{hash:"chain" + i})));
  expect(groups.ranked()).toMatchObject([{copies:9,outlets:9}]);
});

test.each([
  ["a number that is not the station's","wzqx.example"," – 14 hurt"],
  ["another station's call sign","wzqx.example"," – 97.9 KQZZ"],
  ["a frequency on a site that is no station","daily.example"," – 97.9 percent agree"],
  ["a long sentence with the call sign","wzqx.example"," – WZQX presenter denies he was ever there"],
])("behind a headline, %s still counts",(_,outlet,behind) => {
  const groups = new StoryGroups();
  groups.add(story(1,chained,"one.example",{hash:"a"}));
  groups.add(story(2,chained + behind,outlet,{hash:"b"}));
  expect(groups.size).toBe(2);
});

// Until now a masthead only counted beside the same path and minute. The words themselves decide:
// one headline in two papers is one story, whenever within the day each paper printed it.
test.each([
  ["another article path", {url:"https://hazelweekly.example/archive" + bulletinPath}],
  ["another article query", {url:"https://hazelweekly.example" + bulletinPath + "?edition=evening"}],
  ["another reported minute", {t:326}],
  ["no address of its own", {url:"https://hazelweekly.example/"}],
] as const)("one headline under two mastheads is one story with %s",(_,change) => {
  const groups = new StoryGroups();
  groups.add(editionCopy(1,"rbpost.example","River Bend Post"));
  groups.add(editionCopy(2,"hazelweekly.example","Hazel Weekly",change));
  expect(groups.size).toBe(1);
});

test("a geographic edition qualifier can match its domain without identifying a masthead", () => {
  const groups = new StoryGroups();
  groups.add(editionCopy(1,"northshore.example","North Shore"));
  groups.add(editionCopy(2,"eastvalley.example","East Valley"));
  expect(groups.size).toBe(2);
});

test("readable originals and English lines lead, with the best story from each outlet first", () => {
  const groups = new StoryGroups();
  const ar = LANGS.findIndex(lang => lang.tag === "ar");
  const en = LANGS.findIndex(lang => lang.tag === "en");
  for (const [key, outlet, lang] of [
    [5,"river.example",ar], [4,"river.example",en], [3,"river.example",en],
    [2,"bay.example",ar], [1,"bay.example",ar],
  ] as const) {
    const gloss = key === 2 ? {text:"Synthetic English line", source:"mt" as const, model:"fixture", rough:false} : undefined;
    groups.add(story(key, (lang === ar ? "تقرير " : "Dispatch ") + key, outlet, {lang, ...(gloss && {gloss})}));
  }
  expect(groups.ranked(undefined, ["en-GB"]).map(r => r.key)).toEqual([4,2,3,5,1]);
  expect(groups.ranked(undefined, ["ar"]).map(r => r.key)).toEqual([5,2,1,4,3]);
});

test("mere map tags cannot displace a corroborated place headline through reading language or outlet variety", () => {
  const groups = new StoryGroups();
  groups.add(story(3,"County spending rises","one.example",{lang:0}),0,2);
  groups.add(story(2,"مهرجان القاهرة السينمائي يفتح أبوابه","two.example",{lang:3}),0,1);
  groups.add(story(1,"A distant report","three.example",{lang:0}),2,1100);
  const ranked = groups.ranked(t => t.includes("القاهرة"), ["en"]);
  expect(ranked.map(r => r.key)).toEqual([2,3,1]);
  expect(ranked.map(r => !!r.namesPlace)).toEqual([true,false,false]);
});

test("a country's name lifts no row above a nearer one", () => {
  const groups = new StoryGroups();
  groups.add(story(3,"Waterford County approves a bridge budget","river.example"), 0, 1);
  groups.add(story(2,"Egypt: Port opens near Alexandria","bay.example"), 1, 180);
  groups.add(story(1,"Library festival opens in Cairo","desk.example"), 0, 2);
  const ranked = groups.ranked(localityMatcher("Cairo","Egypt"), ["en"], localityMatcher("Egypt","Egypt"));
  expect(ranked.map(r => [r.key, r.namesPlace])).toEqual([[1,true],[3,false],[2,false]]);
});

test("a country's name chooses the first row, and moves no other above a story from many outlets", () => {
  const groups = new StoryGroups();
  for (const [i,title] of ["Ferry fares rise in Egypt","Orchid thief caught in Egypt","Old lighthouse sold in Egypt"].entries())
    groups.add(story(20 + i,title,"desk" + i + ".example"),0,2);
  for (let i = 0; i < 12; i++) groups.add(story(i,"Singer Ada Fernsby cancels every winter concert","paper" + i + ".example"),0,2);
  // Among rows that are otherwise equal, the name still counts.
  groups.add(story(40,"Chess school moves to the old mill","mill.example"),0,2);
  // The namesake's own story stands nearest by its map tag, and still can't lead.
  groups.add(story(30,"Waterford County approves a bridge budget","river.example"),0,1);
  const ranked = groups.ranked(localityMatcher("Cairo","Egypt"), ["en"], localityMatcher("Egypt","Egypt"));
  expect(ranked[0]?.title).toMatch(/in Egypt$/);
  expect(ranked[1]).toMatchObject({title:"Singer Ada Fernsby cancels every winter concert",outlets:12});
  expect(ranked.findIndex(row => row.key === 40)).toBeGreaterThan(ranked.findLastIndex(row => row.title.endsWith("in Egypt")));
});

const [en, es, de, sr, ta] = ["en","es","de","sr","ta"].map(tag => LANGS.findIndex(lang => lang.tag === tag)) as [number,number,number,number,number];
function size(titles: readonly string[], extra: Partial<CityTitle> = {}) {
  const groups = new StoryGroups();
  for (const [i, title] of titles.entries()) groups.add(story(i + 1, title, "desk" + i + ".example", {lang:en, ...extra}));
  return groups.size;
}

test.each([
  ["the names of a country", "Violin maker held in UK on suspicion of forging old labels", "Violin maker held in Britain on suspicion of forging old labels"],
  ["words that say the same", "Gardener held on suspicion of orchid theft linked to Ruritania", "Gardener held on suspicion of orchid theft related to Ruritania"],
  ["an added description", "US gardener held in Britain on suspicion of orchid theft", "Senior U.S. gardener held in U.K. on suspicion of orchid theft"],
  ["an added first name", "Fernsby says the harbour wall will hold through winter", "Ada Fernsby says the harbour wall will hold through winter"],
  ["the source at the end", "Three bridges to close for repairs before the regatta", "Three bridges to close for repairs before the regatta, engineers say"],
  ["a label in front", "Three bridges to close for repairs before the regatta", "UPDATE: Three bridges to close for repairs before the regatta"],
  ["a number in words", "Ferry talks go on for nearly four hours in Port Ellery", "Ferry talks go on for nearly 4 hours in Port Ellery"],
  ["a slip of one letter", "Orchestra postpones its lighthouse concert after storm damage at the pier", "Orchestra postpones its lighthouse concerts after storm damage at the pier"],
  ["the speaker first or last", "Fernsby: harbour wall will hold through the winter storms", "Harbour wall will hold through the winter storms: Fernsby"],
] as const)("one story, one row: %s", (_, a, b) => {
  expect(size([a,b])).toBe(1);
  expect(size([b,a])).toBe(1);
});

test.each([
  ["another number", "Three bridges to close for 12 days before the regatta", "Three bridges to close for 14 days before the regatta"],
  ["a number only one has", "Bridges to close for repairs before the summer regatta", "4 bridges to close for repairs before the summer regatta"],
  ["half as much again", "Forger sentenced to 10 years in prison for selling labels", "Forger sentenced to 10 and a half years in prison for selling labels"],
  ["a negation", "Harbour wall will hold through the winter storms", "Harbour wall will not hold through the winter storms"],
  ["a doubt", "Gardener stole forty orchids from the palace glasshouse", "Gardener allegedly stole forty orchids from the palace glasshouse"],
  ["another person", "Ada Fernsby elected mayor of the harbour district", "Ida Mossop elected mayor of the harbour district"],
  ["another place", "Where to find the cheapest apples and pears in Wetherby", "Where to find the cheapest apples and pears in Bracken"],
  ["a relative", "Mayor Fernsby arrested over forged violin labels in Wetherby", "Son of Mayor Fernsby arrested over forged violin labels in Wetherby"],
  ["another country of the same name", "Envoys from Ruritania arrive for talks on fishing rights", "Envoys from North Ruritania arrive for talks on fishing rights"],
  ["the opposite", "Harbour office lifts the ban on evening ferries for all piers", "Harbour office issues the ban on evening ferries for all piers"],
  ["who did it to whom", "Wetherby beats Bracken in the final of the rowing cup", "Bracken beats Wetherby in the final of the rowing cup"],
  ["another edition of a series", "Road report for the harbour district 10-11-2026 at 07", "Road report for the harbour district 10-11-2026 at 11"],
  ["a short title with more words", "Harbour reopens after storm", "Harbour reopens after storm damage"],
] as const)("two stories, two rows: %s", (_, a, b) => {
  expect(size([a,b])).toBe(2);
  expect(size([b,a])).toBe(2);
});

test("a site's long slogan behind a short headline is not the headline", () => {
  const slogan = " | Port Ellery's first and favourite window on harbour life, sailing and weather";
  const groups = (...titles: [string, string][]) => {
    const news = new StoryGroups();
    for (const [i, [title, outlet]] of titles.entries()) news.add(story(i + 1,title,outlet,{lang:en}));
    return news.size;
  };
  // Two short, different headlines from one outlet.
  expect(groups(["Ferry fares rise" + slogan,"ellery.example"], ["Orchid thief jailed" + slogan,"ellery.example"])).toBe(2);
  // A long part that comes first is the headline, and so is one that two outlets share.
  const headline = "Three bridges to close for repairs before the summer regatta";
  expect(groups([headline + " | Ellery Life","ellery.example"], [headline + " | City desk","ellery.example"])).toBe(1);
  expect(groups(["Ellery Life | " + headline,"ellery.example"], ["City desk | " + headline,"bracken.example"])).toBe(1);
});

test("near-identical wordings merge in other languages, and never across two", () => {
  expect(size(["Un jardinero de EE.UU. detenido en Londres por robar orquídeas", "Un jardinero de Estados Unidos detenido en Londres por robar orquídeas"], {lang:es})).toBe(1);
  expect(size(["Drei Brücken schließen vor der Regatta für Reparaturen", "Drei Brücken schließen vor der Regatta nicht für Reparaturen"], {lang:de})).toBe(2);
  const groups = new StoryGroups();
  const title = "Festival Lumen Aurora Porto Cantabria Orquesta Novena";
  groups.add(story(1,title + " Uno","one.example",{lang:en}));
  groups.add(story(2,title,"two.example",{lang:es}));
  expect(groups.size).toBe(2);
});

test("every wording is held against the first title, so a chain of small additions stops", () => {
  const steps = ["Harbour wall reopens after winter repairs",
    "Harbour wall reopens quietly after winter repairs",
    "Harbour wall reopens quietly after long winter repairs",
    "Harbour wall reopens quietly after long costly winter repairs"];
  const groups = new StoryGroups();
  for (const [i, title] of steps.entries()) groups.add(story(i + 1,title,"desk" + i + ".example",{lang:en}));
  // The third is one word from the second, but two from the first.
  expect(groups.size).toBe(2);
  expect(groups.ranked().map(r => r.copies).sort()).toEqual([1,1]);
});

test("the same words a day later or a country away are another report", () => {
  const title = "Residents told to boil water after the main pipe bursts";
  const at = (iv: number, distanceKm: number) => {
    const groups = new StoryGroups();
    groups.add(story(1,title,"one.example",{lang:en,iv:100}),0,0);
    groups.add(story(2,title + " again","two.example",{lang:en,iv}),0,distanceKm);
    return groups.size;
  };
  expect(at(196,150)).toBe(1);
  expect(at(197,0)).toBe(2);
  expect(at(100,151)).toBe(2);
});

test("a row in a language the visitor reads leads whenever one names the city or the country", () => {
  const tamil = "செங்கோட்டையில் வயலின் திருவிழா தொடங்கியது Londinium";
  const inLondinium = localityMatcher("Londinium","Ruritania"), inRuritania = localityMatcher("Ruritania","Ruritania");
  const rank = (...rows: [number, string, number, Partial<CityTitle>?][]) => {
    const groups = new StoryGroups();
    for (const [key, title, lang, extra] of rows) groups.add(story(key,title,"desk" + key + ".example",{lang,...extra}),0,0);
    return groups.ranked(text => text.includes("Londinium") || inLondinium(text), ["en-GB"], inRuritania).map(r => r.key);
  };
  // The country is enough to lead. The rows behind keep their order.
  expect(rank([4,tamil,ta],[3,tamil + " 2",ta],[2,"Rail strike ends across Ruritania",en],[1,"Apples are cheap",en])).toEqual([2,4,3,1]);
  // An approved English line is readable, a rough one is not.
  const gloss = {text:"Violin festival opens in Londinium", source:"mt" as const, model:"fixture", rough:false};
  expect(rank([3,tamil,ta],[2,tamil + " 2",ta,{gloss}])).toEqual([2,3]);
  expect(rank([3,tamil,ta],[2,tamil + " 2",ta,{gloss:{...gloss,rough:true}}])).toEqual([3,2]);
  // A readable row that names neither may not take the place of one that does.
  expect(rank([2,tamil,ta],[1,"Apples are cheap",en])).toEqual([2,1]);
});

test.each([
  ["Harbournews.example","harbournews.example",null],
  ["Hazel Weekly","hazelweekly.example",null],
  ["World","ember-herald.example",null],
  ["World - HAZEL FM","hazelfm.example",null],
  ["Tag: night_ferries","desk.example",null],
  ["Hazel Weekly | The paper for everyone","hazelweekly.example","https://hazelweekly.example/news/three-bridges-close-before-regatta"],
  ["Hazel Weekly - Music Photo Agency & Prints - Ada Fernsby","hazelweekly.example",null],
] as const)("a page that only names itself is no headline: %s", (title, outlet, url) => {
  const groups = new StoryGroups();
  groups.add(story(1,title,outlet,{lang:en,url}));
  expect(groups.size).toBe(0);
  expect(groups.ranked()).toEqual([]);
});

test.each([
  ["Harbour news","desk.example",null,en],
  ["World cup","desk.example",null,en],
  ["Hazel Weekly wins press award","hazelweekly.example",null,en],
  ["Hazel Weekly | Bridges close today","hazelweekly.example","https://hazelweekly.example/news/three-bridges-close-before-regatta",en],
  // The address spells the headline in another alphabet, so it can't tell a motto from a headline.
  ["Hazel | Мост отворен после обнове","hazel.example","https://hazel.example/vesti/most-otvoren-posle-obnove",sr],
  ["Tag: the ferry crews who never sleep","desk.example",null,en],
] as const)("in doubt a row stays: %s", (title, outlet, url, lang) => {
  const groups = new StoryGroups();
  groups.add(story(1,title,outlet,{lang,url}));
  expect(groups.size).toBe(1);
});

test("no outlet's time lies after the moment GDELT collected its report", () => {
  const groups = new StoryGroups();
  const title = "Three bridges to close for repairs before the regatta";
  groups.add(story(1,title,"ahead.example",{lang:en,iv:100,t:1589}));
  groups.add(story(2,title,"early.example",{lang:en,iv:100,t:1480}));
  const [row] = groups.ranked();
  // Collected in minute 1500, so the stated 1589 can't be.
  expect(row).toMatchObject({key:1,t:1500});
  expect(row?.byOutlet?.map(copy => [copy.outlet,copy.firstAt])).toEqual([["early.example",1480 * 60_000],["ahead.example",1500 * 60_000]]);
  // The second time is GDELT's own, and says so.
  expect(row?.byOutlet?.map(copy => copy.collected)).toEqual([undefined,true]);
});

const theft = [
  "Gardener arrested over orchid theft at the palace", "Palace orchid thief was a gardener, police say",
  "Police hold gardener after orchids vanish from palace", "Gardener accused of stealing palace orchids",
  "Orchid theft: palace gardener in custody", "How a gardener emptied the palace orchid house",
  "Palace gardener arrested as orchids go missing", "Stolen orchids found in gardener's shed near palace",
  "Neighbours shocked by arrest of palace gardener", "Palace thanks police for return of orchids",
];
const others = [
  "Ferry fares rise before the regatta", "Lighthouse museum opens its tower", "Choir wins the northern singing prize",
  "Bakers warn of a flour shortage", "New tram line reaches the harbour", "Rain delays the rowing final",
  "Library lends its first telescopes", "Chess school moves to the old mill", "Beekeepers count a record harvest",
];
/** The titles come newest first, each from an outlet of its own. */
function listed(titles: readonly string[], lang = en) {
  const groups = new StoryGroups();
  for (const [i,title] of titles.entries()) groups.add(story(100 - i,title,"desk" + i + ".example",{lang}),0,2);
  return groups;
}

test("of every eight rows at most two tell the big event, while the place has other stories", () => {
  const rows = listed([...theft, ...others]).ranked(undefined,["en"]).map(row => row.title);
  const told = (from: number) => rows.slice(from,from + 8).filter(title => theft.includes(title)).length;
  expect(rows[0]).toBe(theft[0]);
  expect(told(0)).toBe(2);
  expect(told(8)).toBeGreaterThan(2);
  // The other stories keep their order, and so do the event's own rows.
  expect(rows.filter(title => others.includes(title))).toEqual(others);
  expect(rows.filter(title => theft.includes(title))).toEqual(theft);
});

test("the rule only orders: no row is lost, merged or counted anew", () => {
  const groups = listed([...theft, ...others]);
  const rows = groups.ranked(undefined,["en"]);
  expect(rows).toHaveLength(groups.size);
  expect(new Set(rows.map(row => row.key)).size).toBe(theft.length + others.length);
  expect(rows.every(row => row.copies === 0 && row.outlets === 1)).toBe(true);
});

/** Shows the first rows, as a page of the list does. */
function shownRows(groups: StoryGroups, count: number) {
  const rows = groups.ranked(undefined,["en"]).slice(0,count);
  groups.keep(rows);
  return rows;
}

test("rows on the page keep their order, and later stories go below them", () => {
  const late = ["Marathon runners cross the old town before the river bridge opens", "Harbour lamps go out for one night"];
  const addLater = (groups: StoryGroups) => {
    for (const i of [1,2,3]) groups.add(story(200 + i,late[0] ?? "","paper" + i + ".example",{lang:en}),0,2);
    groups.add(story(300,late[1] ?? "","lamp.example",{lang:en}),0,2);
  };
  // A new list would start with them: one is in three outlets, the other is the newest.
  const fresh = listed(others);
  addLater(fresh);
  expect(fresh.ranked(undefined,["en"]).slice(0,2).map(row => row.title)).toEqual(late);

  const groups = listed(others);
  const before = shownRows(groups,others.length);
  addLater(groups);
  const after = groups.ranked(undefined,["en"]);
  expect(after.slice(0,before.length)).toEqual(before);
  expect(after.slice(before.length).map(row => row.title)).toEqual(late);
});

test("a later copy joins the row on the page, which keeps its title, its link and its place", () => {
  const title = "Transit workers reopen the river crossing after weekend repairs";
  const groups = listed([...others.slice(0,4), title, ...others.slice(4)]);
  const before = shownRows(groups,others.length + 1);
  // The same words with an outlet's name behind them, newer and nearer than the report that is shown.
  groups.add(story(500,title + " | Regional Post","copy.example",{lang:en,url:"https://copy.example/4"}),0,1);
  const after = groups.ranked(undefined,["en"]);
  expect(after.map(row => row.key)).toEqual(before.map(row => row.key));
  expect(after[4]).toMatchObject({title,outlet:"desk4.example",url:null,distanceKm:2,copies:1,outlets:2});
});

test("of any eight rows at most two tell the big event, also where a page was added", () => {
  const more = ["Kite festival fills the beach", "Clockmaker repairs the station clock", "School garden grows giant pumpkins", "Ice rink opens a month early",
    "Village band seeks a drummer", "Old cinema screens silent films", "Fishermen mend nets in the snow", "Potter fires her largest vase",
    "Bridge toll ends after forty years", "Astronomers name a small comet", "Theatre finds a lost script", "Swimmers cross the cold bay"];
  const groups = listed([...theft, ...others]);
  // The page ends with two rows about the theft.
  const before = shownRows(groups,10).map(row => row.title);
  expect(before.slice(-2).every(title => theft.includes(title))).toBe(true);
  for (const [i,title] of more.entries()) groups.add(story(50 - i,title,"later" + i + ".example",{lang:en}),0,2);
  const rows = groups.ranked(undefined,["en"]).map(row => row.title);
  expect(rows.slice(0,10)).toEqual(before);
  expect([...rows].sort()).toEqual([...theft, ...others, ...more].sort());
  // Behind the last other story, only the event is left.
  const end = rows.findLastIndex(title => !theft.includes(title));
  expect(end).toBeGreaterThan(20);
  for (let i = 0; i + 8 <= end; i++) expect(rows.slice(i,i + 8).filter(title => theft.includes(title)).length, "from row " + i).toBeLessThan(3);
});

test("a place with one event only keeps its list as it was", () => {
  expect(listed(theft).ranked(undefined,["en"]).map(row => row.title)).toEqual(theft);
});

test("a story from many outlets isn't held back for sharing two frequent words", () => {
  const perfume = "Palace orchids inspire a perfume launch by Ada Fernsby";
  const at = (outlets: number) => {
    const groups = listed([...theft.slice(0,3), perfume, ...others]);
    let key = 1000;
    const copies = (title: string, count: number) => {
      for (let i = 1; i < count; i++) groups.add(story(key++,title,"paper" + i + ".example",{lang:en}),0,2);
    };
    // Two rows about the theft stand first, so that the event has had its turn.
    for (const title of theft.slice(0,2)) copies(title,12);
    copies(perfume,outlets);
    return groups.ranked().findIndex(row => row.title === perfume);
  };
  expect(at(10)).toBe(2);
  expect(at(9)).toBeGreaterThan(7);
});

test("the place's own name makes no event", () => {
  const titles = [...others.slice(0,4).map(title => title + " in Port Ellery, Ruritania"), ...others.slice(4)];
  const order = (names?: string[]) => listed(titles).ranked(undefined,undefined,undefined,names).map(row => row.title);
  expect(order(["Port Ellery","Ruritania"])).toEqual(titles);
  expect(order()).not.toEqual(titles);
});

test("a name the site doesn't know makes no event, however many headlines have it", () => {
  // The site knows the town in Latin letters only. Here its name stands beside different words each time.
  const ru = LANGS.findIndex(lang => lang.tag === "ru");
  const town = ["В Эллерийской области подорожали паромы до островов", "Музей маяка в Эллерийской области открыл башню", "Хор Эллерийской области победил на северном конкурсе",
    "Музей гавани в Эллерийской области закрыли на ремонт", "Паромы Эллери встали из-за дождя", "Хор и трамвай Эллери сняли в кино", "Паромы и трамвай Эллери подешевели"];
  const rest = ["Пекари предупредили о нехватке муки", "Дождь перенёс финал гребцов", "Библиотека выдаёт телескопы", "Шахматная школа переехала на мельницу",
    "Пасечники собрали рекордный урожай"];
  expect(listed([...town, ...rest],ru).ranked(undefined,["ru"]).map(row => row.title)).toEqual([...town, ...rest]);
});

test("the filler words of every language make no event", () => {
  // Two of these words together would tell an event if they counted.
  const id = LANGS.findIndex(lang => lang.tag === "id");
  const filler = ["Feri baru dengan harga murah untuk pelajar", "Mercusuar dibuka dengan pesta untuk warga", "Paduan suara berlatih dengan guru untuk lomba",
    "Tukang roti bekerja dengan tepung untuk pasar"];
  const rest = ["Trem mencapai pelabuhan", "Hujan menunda balap dayung", "Perpustakaan meminjamkan teleskop", "Sekolah catur pindah gedung", "Peternak lebah panen besar"];
  expect(listed([...filler, ...rest],id).ranked(undefined,["id"]).map(row => row.title)).toEqual([...filler, ...rest]);
});

test("a big event keeps its own name, for it brings other words with it", () => {
  // Everything the town reports that day is about one singer, whose name is in every headline.
  const singer = ["Fans mourn singer Tobias Wrenfield at the harbour", "Singer Tobias Wrenfield dies aged 81", "Tobias Wrenfield: a singer and his harbour",
    "Mayor remembers Tobias Wrenfield", "Why Tobias Wrenfield never left the island", "Last concert of Tobias Wrenfield shown again"];
  const rows = listed([...singer, ...others]).ranked(undefined,["en"]).map(row => row.title);
  expect(rows.slice(0,8).filter(title => singer.includes(title))).toHaveLength(2);
});

test("a name that one outlet puts in all its titles makes no event", () => {
  const order = (outlet: (i: number) => string) => {
    const groups = new StoryGroups();
    const titles = others.map((title,i) => i < 4 ? title + ": Wetherby Almanac" : title);
    for (const [i,title] of titles.entries()) groups.add(story(100 - i,title,i < 4 ? outlet(i) : "desk" + i + ".example",{lang:en}),0,2);
    return groups.ranked().map(row => titles.indexOf(row.title));
  };
  expect(order(i => "paper" + i + ".example").slice(0,4)).not.toEqual([0,1,2,3]);
  expect(order(() => "almanac.example")).toEqual([0,1,2,3,4,5,6,7,8]);
});

test("an event is told apart in a language that writes no spaces", () => {
  const zh = LANGS.findIndex(lang => lang.tag === "zh");
  const event = ["宫殿园丁偷窃兰花被警方逮捕","警方逮捕偷窃宫殿兰花的园丁","宫殿兰花失窃 园丁被捕","偷窃兰花的宫殿园丁承认罪行"];
  const rest = ["渡轮票价下月上涨","灯塔博物馆重新开放","合唱团赢得北方大奖","面包师警告面粉短缺","新电车线通往港口","大雨推迟赛艇决赛","图书馆出借望远镜"];
  const rows = listed([...event, ...rest],zh).ranked(undefined,["zh"]).map(row => row.title);
  expect(rows.slice(0,8).filter(title => event.includes(title))).toHaveLength(2);
});

test("unrelated headlines in an alphabet without spaces make no event", () => {
  const th = LANGS.findIndex(lang => lang.tag === "th");
  const titles = ["ค่าเรือข้ามฟากขึ้นราคาเดือนหน้า", "พิพิธภัณฑ์ประภาคารเปิดหอคอย", "คณะนักร้องประสานเสียงชนะรางวัลภาคเหนือ", "ร้านขนมปังเตือนแป้งขาดตลาด",
    "รถรางสายใหม่ถึงท่าเรือแล้ว", "ฝนตกเลื่อนการแข่งขันเรือพาย", "ห้องสมุดให้ยืมกล้องดูดาวครั้งแรก", "โรงเรียนหมากรุกย้ายไปโรงสีเก่า",
    "คนเลี้ยงผึ้งเก็บน้ำผึ้งได้มากที่สุด", "ชาวเมืองร่วมซ่อมสะพานไม้ริมน้ำ"];
  expect(listed(titles,th).ranked(undefined,["th"]).map(row => row.title)).toEqual(titles);
});

test("a date, a column's name or a paper's name makes no event in Japanese", () => {
  const ja = LANGS.findIndex(lang => lang.tag === "ja");
  const stories = ["渡し船が値上げ", "灯台の塔を公開", "合唱団に北の賞", "小麦粉が不足", "路面電車が港へ", "雨で決勝を延期", "図書館が望遠鏡を貸す", "将棋教室が水車小屋に移転",
    "養蜂家が豊作を喜ぶ"];
  for (const added of ["2026年11月14日 ", "週末の話題 ", "東西新聞デジタル 北浜のニュースサイト ", "Web東西北浜 ", "北浜合同新聞プレミアムオンライン "]) {
    const titles = stories.map((title,i) => i < 5 ? added + title : title);
    expect(listed(titles,ja).ranked(undefined,["ja"]).map(row => row.title)).toEqual(titles);
  }
});
