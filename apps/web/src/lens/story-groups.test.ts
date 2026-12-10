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
  ["another article path", {url:"https://hazelweekly.example/archive" + bulletinPath}],
  ["another article query", {url:"https://hazelweekly.example" + bulletinPath + "?edition=evening"}],
  ["another reported minute", {t:326}],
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

test("a shared generic archive or date path cannot corroborate a headline", () => {
  for (const path of ["/","/2026/04/09/update"]) {
    const groups = new StoryGroups();
    groups.add(editionCopy(1,"rbpost.example","River Bend Post",{url:"https://rbpost.example" + path}));
    groups.add(editionCopy(2,"hazelweekly.example","Hazel Weekly",{url:"https://hazelweekly.example" + path}));
    expect(groups.size).toBe(2);
  }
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

test("a named country follows the city's own story and precedes an unsupported namesake tag", () => {
  const groups = new StoryGroups();
  groups.add(story(3,"Waterford County approves a bridge budget","river.example"), 0, 1);
  groups.add(story(2,"Egypt: Port opens near Alexandria","bay.example"), 1, 180);
  groups.add(story(1,"Library festival opens in Cairo","desk.example"), 0, 2);
  const ranked = groups.ranked(localityMatcher("Cairo","Egypt"), ["en"], localityMatcher("Egypt","Egypt"));
  expect(ranked.map(r => [r.key, r.namesPlace])).toEqual([[1,true],[2,false],[3,false]]);
});
