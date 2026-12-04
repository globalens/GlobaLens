import { expect, test } from "vitest";
import type { CityTitle } from "@globalens/lens/title-table";
import { LANGS } from "@globalens/ui";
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
