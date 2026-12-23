import {createLensCap} from "@globalens/lens/cap";
import {expect,test,vi} from "vitest";
import {TopicQuery} from "../lens/topic-query";
import {bucket,SearchIndex} from "./search-index";
import {searchWorld,type World} from "./world-search";

const root = "https://example.test/reader-search/v3/" + "0".repeat(32) + "/";
const signal = new AbortController().signal;
type Row = [title:string, language:number, hash:string, place:number | number[], reports:unknown[][]];
const point = (longitude:number, latitude:number) => createLensCap(longitude,latitude,0).center.map(n => Math.round(n * 32767));
const report = (iv:number, outlet = "weekly.example", url:string | null = null) => [iv,1,iv * 15,outlet,url];
const row = (title:string, place:number | number[], ...reports:unknown[][]): Row => [title,0,title,place,reports];
// Two squares, one at 30° E 50° N and one at 100° W 40° N, then one country without a town.
const kyiv = point(30.5,50.4), kansas = point(-99.5,40.5);
const rows = [row("Synthetic market opens",kyiv,report(40),report(39,"daily.example")), row("Synthetic harbour",kyiv,report(30)),
  row("Synthetic market closes",kansas,report(50)), row("National market report",0,report(60))];

/** The index as the job writes it, two headlines to a file and four parts. */
function index(headlines:Row[] = rows, terms:Record<string,number[]> = {market:[3,2,0],opens:[0],harbour:[1],synthetic:[2,0,1]}) {
  const files:Record<string,unknown> = {"places.json":{v:3,chunk:2,parts:4,squares:[140 * 360 + 210,2,130 * 360 + 80,1],
    areas:[[1,"UP",1,"Ukraine"]]}};
  for (let part = 0; part < 4; part++) files[`terms-${part}.json`] = Object.fromEntries(Object.entries(terms).filter(([word]) => bucket(word,4) === part));
  for (let i = 0; i < headlines.length; i += 2) files[`rows-${i / 2}.json`] = headlines.slice(i,i + 2);
  const fetcher = vi.fn<typeof fetch>(async url => new Response(JSON.stringify(files[(url as URL).href.slice(root.length)])));
  return {found:new SearchIndex(root,fetcher),fetcher,files};
}
const titles = ({groups}:World) => groups.map(([hit]) => hit?.title);

test("every word has to be there, and only the files with matches are read", async () => {
  const {found,fetcher} = index();
  expect(await found.find("market synthetic")).toEqual([2,0]);
  expect(titles(await searchWorld(found,"Márket opens"))).toEqual([]);
  expect(titles(await searchWorld(found,"MARKET opens"))).toEqual(["Synthetic market opens"]);
  expect(fetcher.mock.calls.map(([url]) => (url as URL).href.slice(root.length)).filter(file => file.startsWith("rows"))).toEqual(["rows-0.json"]);
});

test("the world comes newest first, and a headline without a town says what it names", async () => {
  const {groups,more} = await searchWorld(index().found,"market");
  const hits = groups.flat();
  expect(more).toBe(false);
  expect(hits.map(hit => [hit.title,hit.outlet,hit.area])).toEqual([["National market report","weekly.example","Ukraine"],
    ["Synthetic market closes","weekly.example",undefined],["Synthetic market opens","weekly.example",undefined],["Synthetic market opens","daily.example",undefined]]);
  expect(hits[0]?.place).toBeUndefined();
  expect(hits[1]?.place?.latitude).toBeCloseTo(40.5,1);
  expect(groups.map(group => group.length)).toEqual([1,1,2]);
});

test("one lookup answers for a ring, a country and the world", async () => {
  const {found,fetcher} = index();
  const ring = (longitude:number,latitude:number,km:number,language:number | null = null) =>
    new TopicQuery(found,"market",createLensCap(longitude,latitude,km / 6371),undefined,language).next(signal);
  const near = await ring(30,50,200);
  expect(near).toMatchObject({more:false,rows:[{title:"Synthetic market opens",copies:1,outlets:2,proximity:0}]});
  expect(near.rows[0]?.distanceKm).toBeGreaterThan(40);
  expect((await ring(30,50,20)).rows).toEqual([]);
  expect((await ring(30,50,200,3)).rows).toEqual([]);
  expect((await ring(0,45,9000)).rows).toHaveLength(2);
  const area = new TopicQuery(found,"market",createLensCap(0,0,1),{kind:1,code:"UP",name:"Ukraine"},null);
  expect(await area.next(signal)).toMatchObject({more:false,rows:[{title:"National market report"}]});
  // Another ring asked for no word again.
  expect(fetcher.mock.calls.filter(([url]) => (url as URL).href.includes("terms-"))).toHaveLength(1);
});

test("a headline near the ring's edge is found, also when the middle of its square lies outside", async () => {
  const {found,files} = index([row("Synthetic market opens",point(30.9,50.9),report(40))],{market:[0]});
  files["places.json"] = {v:3,chunk:2,parts:4,squares:[140 * 360 + 210,1],areas:[]};
  const {rows:near} = await new TopicQuery(found,"market",createLensCap(31.2,50.9,30 / 6371),undefined,null).next(signal);
  expect(near.map(({title,distanceKm}) => [title,distanceKm])).toEqual([["Synthetic market opens",21]]);
  // Its place comes with it, for the map.
  expect(near[0]?.place?.longitude).toBeCloseTo(30.9,1);
  expect(near[0]?.place?.latitude).toBeCloseTo(50.9,1);
});

test("a long list comes in pages, each from a few files", async () => {
  const many = Array.from({length:120},(_,i) => row(`Synthetic item ${i} ${String.fromCharCode(97 + i % 26)}${i}`,kyiv,report(1000 - i)));
  const {found,fetcher,files} = index(many,{synthetic:many.map((_,i) => i)});
  files["places.json"] = {v:3,chunk:2,parts:4,squares:[140 * 360 + 210,120],areas:[]};
  const query = new TopicQuery(found,"synthetic",createLensCap(30.5,50.4,0.1),undefined,null);
  const first = await query.next(signal);
  expect(first).toMatchObject({more:true});
  expect(first.rows).toHaveLength(48);
  expect(fetcher.mock.calls.filter(([url]) => (url as URL).href.includes("rows-"))).toHaveLength(24);
  expect((await query.next(signal)).rows).toHaveLength(96);
  expect(await query.next(signal)).toMatchObject({more:false,rows:{length:120}});
});

test("titles that no list shows are not an answer", async () => {
  const {found} = index([row("%%title%% | Synthetic Market",kyiv,report(40)),row("Editors investigate the %%title%% publishing bug",kyiv,report(30))],{market:[0],title:[0,1]});
  expect(await searchWorld(found,"market")).toEqual({groups:[],more:false});
  expect(titles(await searchWorld(found,"title"))).toEqual(["Editors investigate the %%title%% publishing bug"]);
});

test.each([[60,1,900,"weekly.example","javascript:alert(1)"],[Number.MAX_SAFE_INTEGER,1,900,"weekly.example",null],
  [60,1,900,"weekly.example",null,["","model",false]]])("an unusable report is refused: %j", async (...broken) => {
  await expect(searchWorld(index([row("Synthetic market opens",kyiv,broken)],{market:[0]}).found,"market")).rejects.toThrow("Invalid search result");
});

test("the parts of one typed word stand side by side, in the world and in a ring", async () => {
  // The index offers both, because both have the pair "9 11" or the letters somewhere.
  const {found,files} = index([row("Court hears 9/11 case",kyiv,report(40)),row("Score 9 to 3, then 11",kyiv,report(30)),
    row("北海道の大雪",kyiv,report(20)),row("海道から北海へ",kyiv,report(10))],
  {"9 11":[0,1],北海:[2,3],海道:[2,3]});
  files["places.json"] = {v:3,chunk:2,parts:4,squares:[140 * 360 + 210,4],areas:[]};
  const ring = async (topic:string) => (await new TopicQuery(found,topic,createLensCap(30.5,50.4,0.1),undefined,null).next(signal)).rows.map(row => row.title);
  expect(titles(await searchWorld(found,"9/11"))).toEqual(["Court hears 9/11 case"]);
  expect(await ring("9/11")).toEqual(["Court hears 9/11 case"]);
  expect(titles(await searchWorld(found,"北海道"))).toEqual(["北海道の大雪"]);
  expect(await ring("北海道")).toEqual(["北海道の大雪"]);
});

test("an English line is found and stays with its report", async () => {
  const {found} = index([row("Mercado sintético",kyiv,[...report(40),["A synthetic market","fixture",true]])],{market:[0]});
  expect((await searchWorld(found,"market")).groups[0]?.[0]?.gloss).toEqual({text:"A synthetic market",source:"mt",model:"fixture",rough:true});
});

test("a slow line gets its answer, and the files of one page are asked for together", async () => {
  const many = Array.from({length:8},(_,i) => row(`Synthetic market ${i} ${"abcdefgh"[i]}`,kyiv,report(40 - i)));
  const {found,fetcher,files} = index(many,{market:[0,1,2,3,4,5,6,7]});
  let waiting = 0, most = 0;
  fetcher.mockImplementation(async (url,init) => {
    most = Math.max(most,++waiting);
    await new Promise(resolve => setTimeout(resolve,30));
    waiting--;
    init?.signal?.throwIfAborted();
    return new Response(JSON.stringify(files[(url as URL).href.slice(root.length)]));
  });
  expect((await searchWorld(found,"market")).groups).toHaveLength(8);
  expect(most).toBe(4);
});

test("a file that failed is asked for again", async () => {
  const {found,fetcher} = index();
  fetcher.mockRejectedValueOnce(new TypeError("offline"));
  await expect(searchWorld(found,"market")).rejects.toThrow("offline");
  expect((await searchWorld(found,"market")).groups).toHaveLength(3);
});

const words = "amber bridge candle desert engine forest garden hammer island jungle kitchen lantern meadow needle".split(" ");
test("one story from a chain of stations is one row, and the list reads on for others", async () => {
  const story = "Rowing club unveils a new boathouse beside the northern harbour";
  const chain = Array.from({length:14},(_,i) => row(`${story} – ${90 + i}.${i % 10} W${"ABCDEFGHIJKLMN"[i]}QX`,kyiv,
    report(400 - i,`w${"abcdefghijklmn"[i]}qx.example`)));
  const others = words.map((word,i) => row(`The ${word} harbour report`,kyiv,report(300 - i)));
  const {found,fetcher} = index([...chain,...others],{harbour:[...chain,...others].map((_,i) => i)});
  const {groups,more} = await searchWorld(found,"harbour");
  expect(groups.map(group => group.length)).toEqual([14,...Array<number>(11).fill(1)]);
  expect(more).toBe(true);
  expect(fetcher.mock.calls.filter(([url]) => (url as URL).href.includes("rows-"))).toHaveLength(14);
});

test("a search stops after 72 files, and does not say that nothing is there", async () => {
  const many = Array.from({length:400},(_,i) => row(`Synthetic item ${i} ${words[i % 14]}`,kyiv,report(1000 - i)));
  many[390] = row("Synthetic late one",kyiv,report(2));
  const {found,fetcher,files} = index(many,{synthetic:many.map((_,i) => i),北海:many.map((_,i) => i),海道:many.map((_,i) => i)});
  files["places.json"] = {v:3,chunk:2,parts:4,squares:[140 * 360 + 210,400],areas:[]};
  const read = () => fetcher.mock.calls.filter(([url]) => (url as URL).href.includes("rows-")).length;
  expect(await searchWorld(found,"北海道")).toEqual({groups:[],more:true});
  expect(read()).toBe(72);
  const other = index(many,{synthetic:many.map((_,i) => i)});
  other.files["places.json"] = files["places.json"];
  const query = new TopicQuery(other.found,"synthetic",createLensCap(30.5,50.4,0.1),undefined,5);
  expect(await query.next(signal)).toMatchObject({rows:[],more:true});
  expect(other.fetcher.mock.calls.filter(([url]) => (url as URL).href.includes("rows-"))).toHaveLength(72);
  // Each press reads on, to the end.
  await query.next(signal);
  expect(await query.next(signal)).toMatchObject({rows:[],more:false});
});

test("after a ring's own list comes only what it did not list", async () => {
  // The same report also names a second place, and another outlet has the ring's headline there, newer.
  const {found} = index([row("Synthetic market opens",kyiv,report(40),report(39,"daily.example")), row("Synthetic harbour",kyiv,report(30)),
    row("Synthetic market opens",kansas,report(45,"other.example"),report(40)), row("Synthetic market closes",kansas,report(35))],{market:[2,0,3],synthetic:[2,0,3,1]});
  const query = new TopicQuery(found,"market",createLensCap(30,50,200 / 6371),undefined,null);
  const {rows:listed} = await query.next(signal);
  expect(listed.map(({title}) => title)).toEqual(["Synthetic market opens"]);
  const world = await searchWorld(found,"market",{rows:listed,has:hit => query.has(hit)});
  expect(titles(world)).toEqual(["Synthetic market closes"]);
  expect(world.more).toBe(false);
  // By its reports alone too, when no wording tells.
  expect(titles(await searchWorld(found,"market",{rows:[],has:hit => query.has(hit)}))).toEqual(["Synthetic market closes"]);
  expect(titles(await searchWorld(found,"market"))).toEqual(["Synthetic market opens","Synthetic market closes"]);
});
