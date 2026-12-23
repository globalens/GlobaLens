import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import * as titleTables from "@globalens/lens/title-table";
import { LensQuery } from "./query";
import { TitleCache } from "./title-cache";
import { areaGroups } from "./areas";

const data = readFileSync(new URL("../../../../packages/lens/tests/fixtures/titles.arrow", import.meta.url));
const key = "live/dt=2026-11-10/titles/" + "c".repeat(32) + ".arrow";
const ref = { key, bytes: data.length, rows: 4 };
const base = "https://data.example/";
const cap = createLensCap(0, 0, 0.1);
const vectors = new Float32Array([1,0,0, 1,0,0, 1,0,0, 0,1,0]);
const entry = {
  data: { points: { key: Uint32Array.of(1,2,3,4), iv: Uint32Array.of(123456,123456,123456,123456),
    lang: Uint8Array.of(0,0,255,0), cell: Uint8Array.of(15,15,15,15) } },
  titles: {kind: "unit" as const, index: {cells: {"15": ref}, country: null}},
};
test("joins only exact in-cap identities, collapses copies, and sorts decoded rows", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(data)));
  const query = new LensQuery(base, [entry], cap, () => vectors, fetcher);
  const result = await query.next(new AbortController().signal);
  expect(result.rows.map(row => row.key)).toEqual([1,3]);
  expect(result.rows[0]).toMatchObject({copies:1,outlets:2,title:"Synthetic morning report"});
  expect(result.rows[1]?.title).toBe("تقرير تجريبي");
  expect(result.rows[1]?.byOutlet).toBeUndefined();
  expect(result.more).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("per-outlet counts and earliest times follow distinct matching identities across pages", async () => {
  const article = (key: number, t: number, outlet: string, hash: string) => ({
    key, iv: 123456, t, outlet, hash, title: "Synthetic dispatch", url: null, lang: 0,
  });
  const original = article(1, 100, "a.example", "same");
  const pageOne = [
    original, article(2, 90, "b.example", "same"),
    ...Array.from({length: 49}, (_, n) => article(n + 10, n + 101, "solo.example", String(n))),
  ];
  const pageTwo = [
    original, article(3, 60, "a.example", "same"), article(4, 210, "b.example", "same"),
    {...article(5, 55, "wrong-language.example", "same"), lang: 1}, article(6, 45, "outside.example", "same"),
    article(7, 40, "", "same"), article(8, 50, "  ", "same"),
  ];
  // The surrounding query still resolves actual object references and joins each returned identity to the cap.
  const decoder = vi.spyOn(titleTables, "decodeCityTitles")
    .mockReturnValueOnce(pageOne).mockReturnValueOnce(pageTwo);
  const group = (rows: typeof pageOne, suffix: string) => ({
    data: {points: {
      iv: Uint32Array.from(rows, r => r.iv),
      key: Uint32Array.from(rows, r => r.key),
      lang: Uint8Array.from(rows, r => r.lang),
      cell: Uint8Array.from(rows, () => 15),
    }},
    titles: {kind:"unit" as const, index:{cells:{15:{...ref, key:key.replace("c".repeat(32), suffix.repeat(32))}}}},
  });
  const groups = [group(pageOne,"a"),group(pageTwo.filter(r => r.key !== 6),"b")];
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(data)));
  const unitVectors = (entry: (typeof groups)[number]) =>
    Float32Array.from({length: entry.data.points.key.length * 3}, (_, i) => i % 3 === 0 ? 1 : 0);
  const query = new LensQuery(base, groups, cap, unitVectors, fetcher, undefined, 0);
  try {
    const first = await query.next(new AbortController().signal);
    const initial = first.rows.find(r => r.hash === "same");
    expect(first.more).toBe(true);
    expect(initial?.byOutlet).toEqual([
      {outlet:"b.example",count:1,firstAt:90*60_000}, {outlet:"a.example",count:1,firstAt:100*60_000},
    ]);
    const next = await query.next(new AbortController().signal);
    expect(next.more).toBe(false);
    // The row is on the page, so it keeps the report it was shown with, although a newer copy came.
    expect(next.rows.find(r => r.hash === "same")).toMatchObject({key:1,copies:5,outlets:2,byOutlet:[
      {outlet:"",count:2,firstAt:40*60_000},
      {outlet:"a.example",count:2,firstAt:60*60_000}, {outlet:"b.example",count:2,firstAt:90*60_000},
    ]});
    expect(initial?.byOutlet?.[0]?.count).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    decoder.mockRestore();
  }
});

/** Five title objects of thirty reports, one of them larger than a step. Each is newer than the last. */
function fiveObjects() {
  const sizes = [150_000, 120_000, 400_000, 60_000, 90_000], count = 30;
  const entries = sizes.map((bytes, n) => ({
    data:{points:{iv:new Uint32Array(count).fill(123456),key:Uint32Array.from({length:count}, (_,i) => n * 100 + i),
      lang:new Uint8Array(count),cell:new Uint8Array(count).fill(15)}},
    titles:{kind:"unit" as const,index:{cells:{15:{key:key.replace("c".repeat(32),String(n).repeat(32)),bytes,rows:count}},country:null}},
  }));
  const decoder = vi.spyOn(titleTables,"decodeCityTitles").mockImplementation(bytes => {
    const n = bytes[0] ?? 0;
    if (n >= sizes.length || bytes.some(byte => byte !== n)) throw new Error("Corrupt titles");
    return Array.from({length:count}, (_,i) => ({key:n * 100 + i, iv:123456, t:n * 100 + i, outlet:`desk-${n * 100 + i}.example`,
      hash:`${n}/${i}`, title:`Synthetic dispatch number ${n * 100 + i}`, url:null, lang:0}));
  });
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const n = Number(/([0-9])[.]arrow$/.exec(String(input))?.[1]), size = sizes[n] ?? 0;
    const range = /^bytes=([0-9]+)-([0-9]+)$/.exec(new Headers(init?.headers).get("range") ?? "");
    const [from, to] = range ? [Number(range[1]), Number(range[2])] : [0, size - 1];
    return new Response(new Uint8Array(to - from + 1).fill(n), range ? {status:206, headers:{"Content-Range":`bytes ${from}-${to}/${size}`}} : {});
  });
  const cache = new TitleCache(base);
  /** Every page of a new list, by its rows. A step that fails is tried again. */
  const pages = async () => {
    const query = new LensQuery(base,entries,cap,entry => Float32Array.from({length:entry.data.points.key.length * 3}, (_,i) => i % 3 ? 0 : 1),
      fetcher,undefined,null,cache);
    const signal = new AbortController().signal, seen: string[][] = [];
    for (let more = true; more;) {
      const page = await query.next(signal).catch(() => query.next(signal));
      seen.push(page.rows.map(row => row.hash));
      more = page.more;
    }
    return seen;
  };
  return {fetcher, pages, restore:() => decoder.mockRestore()};
}

test("every page starts with the rows of the page before, and shows no story twice", async () => {
  const {pages, restore} = fiveObjects();
  try {
    const seen = await pages();
    expect(seen.length).toBeGreaterThan(3);
    for (const [i,page] of seen.entries()) {
      expect(page.slice(0,seen[i - 1]?.length ?? 0)).toEqual(seen[i - 1] ?? []);
      expect(new Set(page).size).toBe(page.length);
    }
    expect(seen.at(-1)).toHaveLength(150);
  } finally { restore(); }
});

test("the same presses give the same pages from an empty cache, from a full one and after a failure", async () => {
  const {fetcher, pages, restore} = fiveObjects();
  try {
    const seen = await pages(), requests = fetcher.mock.calls.length;
    expect(await pages()).toEqual(seen);
    expect(fetcher).toHaveBeenCalledTimes(requests);
  } finally { restore(); }
  for (const [nth, answer] of [[2, () => { throw new TypeError("offline"); }], [1, () => new Response(new Uint8Array(150_000).fill(9))]] as const) {
    const {fetcher, pages, restore} = fiveObjects();
    try {
      const seen = await pages();
      const again = fiveObjects();
      const good = again.fetcher.getMockImplementation() as typeof fetch;
      let request = 0;
      again.fetcher.mockImplementation(async (input, init) => ++request === nth ? answer() : good(input, init));
      expect(await again.pages()).toEqual(seen);
      expect(again.fetcher).toHaveBeenCalledTimes(fetcher.mock.calls.length + 1);
    } finally { restore(); }
  }
});

test("does not fetch a cell or a country shard for an empty cap", async () => {
  const fetcher=vi.fn<typeof fetch>();
  const far=createLensCap(180,0,.1);
  const query=new LensQuery(base,[entry],far,()=>vectors,fetcher);
  expect((await query.next(new AbortController().signal)).rows).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});

test("extra desktop shards cannot change the initial order but remain available on continuation", async () => {
  const extraKey = key.replace("c".repeat(32), "e".repeat(32));
  const extra = {
    data:{points:{iv:Uint32Array.of(123456),key:Uint32Array.of(10),lang:Uint8Array.of(0),cell:Uint8Array.of(15)}},
    titles:{kind:"unit" as const,index:{cells:{15:{...ref,key:extraKey}},country:null}},
  };
  const decoder = vi.spyOn(titleTables,"decodeCityTitles");
  const original = titleTables.decodeCityTitles(data,ref.rows);
  decoder.mockReturnValueOnce(original).mockReturnValueOnce(original).mockReturnValueOnce([{
    key:10, iv:123456, t:1000, outlet:"extra.example", hash:"desktop-supplement", title:"Synthetic older coverage", url:null, lang:0,
  }]);
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(data)));
  const signal = new AbortController().signal;
  try {
    const phone = new LensQuery(base,[entry],cap,() => vectors,fetcher);
    const desktop = new LensQuery(base,[entry,extra],cap,candidate => vectors.subarray(0, candidate.data.points.iv.length * 3),
      fetcher,undefined,null,undefined,"",undefined,1);
    const first = await phone.next(signal);
    expect(await desktop.next(signal)).toEqual({...first,more:true});
    expect(fetcher.mock.calls.map(([input])=>input)).toEqual([base+key,base+key]);
    expect((await desktop.next(signal)).rows.map(row=>row.title)).toContain("Synthetic older coverage");
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(base+extraKey);
  } finally {
    decoder.mockRestore();
  }
});

test("charges the hourly index and a busy title shard to the same step, then resumes", async () => {
  const trueKey = key.replace("/titles/", "/hour/");
  const indexKey = trueKey.replace(".arrow", ".json");
  const index = JSON.stringify({ v: 1, cells: { "15": { ...ref, key: trueKey } }, country: null })
    .padEnd(249_995, " ");
  const hourly = { ...entry, titles: { kind: "hour" as const, ref: { key: indexKey, bytes: index.length, rows: 0 } } };
  const ranges: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (input === base + indexKey) {
      // The browser exposes decoded JSON while preserving the content encoding and wire length.
      return new Response(index, { headers: { "Content-Encoding": "gzip", "Content-Length": "158" } });
    }
    expect(input).toBe(base + trueKey);
    const range = new Headers(init?.headers).get("Range") ?? "";
    ranges.push(range);
    const parts = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!parts) throw new Error("Expected a range");
    const start = Number(parts[1]), end = Number(parts[2]);
    return new Response(new Uint8Array(data.subarray(start, end + 1)), {
      status: 206, headers: { "Content-Range": `bytes ${start}-${end}/${data.length}` },
    });
  });
  const cache = new TitleCache(base);
  const revisit = () => new LensQuery(base, [hourly], cap, () => vectors, fetcher, undefined, null, cache);
  const query = revisit();
  const signal = new AbortController().signal;
  expect(await query.next(signal)).toEqual({ rows: [], more: true });
  expect((await query.next(signal)).rows.map(r => r.key)).toEqual([1, 3]);
  const warmed = revisit();
  expect(await warmed.next(signal)).toEqual({ rows: [], more: true });
  expect((await warmed.next(signal)).rows.map(r => r.key)).toEqual([1, 3]);
  expect(ranges).toEqual(["bytes=0-4", `bytes=5-${data.length - 1}`]);
});

test("an invalid title path cannot start a request", async () => {
  const fetcher=vi.fn<typeof fetch>();
  const bad={...entry,titles:{kind:"unit" as const,index:{cells:{"15":{...ref,key:"https://other.example/secret"}}}}};
  const query=new LensQuery(base,[bad],cap,()=>vectors,fetcher);
  await expect(query.next(new AbortController().signal)).rejects.toThrow("object key");
  expect(fetcher).not.toHaveBeenCalled();
});

test("opening a country group requests only its title object and counts no city rows", async () => {
  const root = new URL("../../e2e/fixtures/lens-feed/", import.meta.url);
  const pointer = JSON.parse(readFileSync(new URL("now.json", root), "utf-8"));
  const pass = JSON.parse(readFileSync(new URL(pointer.manifest, root), "utf-8"));
  const index = pass.open[0].titles;
  const countryBytes = readFileSync(new URL(index.country.key, root));
  const fetcher = vi.fn<typeof fetch>(async url => {
    expect(url).toBe(base + index.country.key);
    return new Response(new Uint8Array(countryBytes));
  });
  const areaEntry = {data:{...entry.data,areas:{kind:Uint8Array.of(1,0),code:["XX",""],lang:Uint8Array.of(0,255),n:Uint32Array.of(1,8)}},
    titles:{kind:"unit" as const,index}};
  const query = new LensQuery(base,[areaEntry],cap,() => {throw new Error("an area is not a point");},
    fetcher,{kind:1,code:"XX"});
  expect((await query.next(new AbortController().signal)).rows.map(r=>r.title)).toEqual(["Synthetic country dispatch"]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("opening a country reads on until it has headlines, though its first hour is larger than one step", async () => {
  const root = new URL("../../e2e/fixtures/lens-feed/", import.meta.url);
  const pointer = JSON.parse(readFileSync(new URL("now.json", root), "utf-8"));
  const {country} = JSON.parse(readFileSync(new URL(pointer.manifest, root), "utf-8")).open[0].titles;
  const countryBytes = readFileSync(new URL(country.key, root));
  const titleKey = country.key.replace(/\/[^/]+\/([^/]+)$/, "/hour/$1");
  const indexKey = key.replace("/titles/", "/hour/").replace(".arrow", ".json");
  // The index leaves a few bytes of the first step, so the titles need a second one.
  const index = JSON.stringify({v:1, cells:{}, country:{...country, key:titleKey}}).padEnd(249_995, " ");
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (input === base + indexKey) return new Response(index);
    expect(input).toBe(base + titleKey);
    const parts = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get("Range") ?? "");
    if (!parts) return new Response(new Uint8Array(countryBytes));
    const [start, end] = [Number(parts[1]), Number(parts[2])];
    return new Response(new Uint8Array(countryBytes.subarray(start, end + 1)), {
      status:206, headers:{"Content-Range":`bytes ${start}-${end}/${countryBytes.length}`},
    });
  });
  const hour = {data:{...entry.data, areas:{kind:Uint8Array.of(1), code:["XX"], lang:Uint8Array.of(0), n:Uint32Array.of(1)}},
    titles:{kind:"hour" as const, ref:{key:indexKey, bytes:index.length, rows:0}}};
  const open = (topic = "") => new LensQuery(base, [hour], cap, () => vectors, fetcher, {kind:1, code:"XX"}, null, undefined, topic)
    .next(new AbortController().signal);
  const page = await open();
  expect(page.rows.map(row => row.title)).toEqual(["Synthetic country dispatch"]);
  expect(page.more).toBe(false);
  // A word that no headline has would read the whole day, so a search still stops after each step.
  expect(await open("lighthouse")).toEqual({rows:[], more:true});
});

test("a country's own name makes no event in its list", async () => {
  const titles = ["Ferry fares rise in Port Ruritania", "Port Ruritania lighthouse opens its tower", "Choir of Port Ruritania wins a prize", "Port Ruritania bakers warn of a shortage",
    "New tram line reaches the harbour", "Rain delays the rowing final", "Library lends its first telescopes", "Chess school moves to the old mill", "Beekeepers count a record harvest"];
  const decoder = vi.spyOn(titleTables,"decodeAreaTitles").mockImplementation(() => titles.map((title,i) =>
    ({key:i, iv:123456, t:1000 - i, outlet:"desk" + i + ".example", hash:String(i), title, url:null, lang:0, kind:1, code:"XX"})));
  const areaEntry = {data:{...entry.data, areas:{kind:Uint8Array.of(1), code:["XX"], lang:Uint8Array.of(0), n:Uint32Array.of(9)}},
    titles:{kind:"unit" as const, index:{cells:{}, country:ref}}};
  const order = async (name?: string) => (await new LensQuery(base,[areaEntry],cap,() => vectors,
    async () => new Response(new Uint8Array(data)),{kind:1, code:"XX", ...(name && {name})}).next(new AbortController().signal)).rows.map(row => row.title);
  try {
    expect(await order("Port Ruritania")).toEqual(titles);
    // Two words that always stand together could also be a person the news is about, so without the name they count.
    expect(await order()).not.toEqual(titles);
  } finally {
    decoder.mockRestore();
  }
});

test("a cancelled settle cannot produce a headline page", async () => {
  const controller = new AbortController();
  const fetcher = vi.fn<typeof fetch>(async () => {
    controller.abort();
    return new Response(new Uint8Array(data));
  });
  const query = new LensQuery(base, [entry], cap, () => vectors, fetcher);
  await expect(query.next(controller.signal)).rejects.toThrow();
});

test("prefers the newest matching interval when an hourly index points to several cells", async () => {
  const olderKey = key.replace("c".repeat(32), "a".repeat(32)).replace("/titles/", "/hour/");
  const newerKey = key.replace("/titles/", "/hour/");
  const indexKey = newerKey.replace(".arrow", ".json");
  const index = JSON.stringify({
    v: 1,
    cells: { 15: { ...ref, key: olderKey }, 16: { ...ref, key: newerKey } },
    country: null,
  });
  const hourly = {
    data: { points: {
      iv: Uint32Array.of(123455, 123456), key: Uint32Array.of(1, 2), lang: Uint8Array.of(0, 0), cell: Uint8Array.of(15, 16),
    } },
    titles: { kind: "hour" as const, ref: { key: indexKey, bytes: index.length, rows: 0 } },
  };
  const urls: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async input => {
    urls.push(String(input));
    return new Response(input === base + indexKey ? index : new Uint8Array(data));
  });
  const query = new LensQuery(base, [hourly], cap, () => vectors.subarray(0, 6), fetcher);
  await query.next(new AbortController().signal);
  expect(urls).toEqual([base + indexKey, base + newerKey, base + olderKey]);
});

test("only selected-language rows count toward headlines, copies and outlet counts", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(data)));
  const matches = new LensQuery(base, [entry], cap, () => vectors, fetcher, undefined, 255);
  const result = await matches.next(new AbortController().signal);
  expect(result.rows.map(row => [row.key, row.lang, row.copies, row.outlets])).toEqual([[3,255,0,1]]);
  const absent = new LensQuery(base, [entry], cap, () => vectors, fetcher, undefined, 1);
  expect((await absent.next(new AbortController().signal)).rows).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("a published title template never displaces a real headline or counts as a loaded copy", async () => {
  const rows = titleTables.decodeCityTitles(data,ref.rows);
  const decoder = vi.spyOn(titleTables,"decodeCityTitles").mockReturnValue(rows.map(row => row.key === 2
    ? {...row,title:"%%title%% | Synthetic Guide"} : row));
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(data)));
  try {
    const result = await new LensQuery(base,[entry],cap,() => vectors,fetcher,undefined,0).next(new AbortController().signal);
    expect(result.rows.map(row => [row.title,row.copies,row.outlets])).toEqual([["Synthetic morning report",0,1]]);
  } finally {
    decoder.mockRestore();
  }
});

test("area headers and requests respect language before and after the shared Arrow read", async () => {
  const root = new URL("../../e2e/fixtures/lens-feed/", import.meta.url);
  const pointer = JSON.parse(readFileSync(new URL("now.json", root), "utf-8"));
  const pass = JSON.parse(readFileSync(new URL(pointer.manifest, root), "utf-8"));
  const index = pass.open[0].titles;
  const country = { kind: 1 as const, code: "XX" };
  const areas = {
    kind: Uint8Array.of(1, 1, 0), code: ["XX", "XX", ""],
    lang: Uint8Array.of(0, 15, 15), n: Uint32Array.of(1, 5, 9),
  };
  const e = {data:{ ...entry.data, areas }, titles:{kind:"unit" as const, index}};
  expect(areaGroups([e], [country], 15)).toEqual([{...country,count:5}]);
  expect(areaGroups([e,e], [country], 15, 1)).toEqual([{...country,count:5}]);
  // A place present only in the extra desktop intervals remains available on request.
  expect(areaGroups([e], [country], 15, 0)).toEqual([{...country,count:0}]);
  expect(areaGroups([e], [country], 7)).toEqual([]);
  const fetcher = vi.fn<typeof fetch>(async () =>
    new Response(new Uint8Array(readFileSync(new URL(index.country.key, root)))));
  const outside = new LensQuery(base, [e], cap, () => vectors, fetcher, country, 7);
  expect((await outside.next(new AbortController().signal)).rows).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
  // The selected aggregate may consist entirely of articles with no display title.
  const untitled = new LensQuery(base, [e], cap, () => vectors, fetcher, country, 15);
  expect((await untitled.next(new AbortController().signal)).rows).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("returning to a language reuses complete index and title objects but filters each query afresh", async () => {
  const cache = new TitleCache(base);
  const hourKey = key.replace("/titles/", "/hour/");
  const indexKey = hourKey.replace(".arrow", ".json");
  const index = JSON.stringify({v:1, cells:{15:{...ref,key:hourKey}}, country:null});
  const hourly = {...entry, titles:{kind:"hour" as const, ref:{key:indexKey,bytes:index.length,rows:0}}};
  const fetcher = vi.fn<typeof fetch>(async input =>
    new Response(String(input).endsWith(".json") ? index : new Uint8Array(data)));
  const run = (url: string, language: number) =>
    new LensQuery(url, [hourly], cap, () => vectors, fetcher, undefined, language, cache).next(new AbortController().signal);
  expect((await run(base,0)).rows.map(r => r.key)).toEqual([1]);
  expect((await run(base,255)).rows.map(r => r.key)).toEqual([3]);
  expect((await run(base,0)).rows[0]).toMatchObject({copies:1,outlets:2});
  expect(fetcher).toHaveBeenCalledTimes(2);
  await run("https://different.example/",0);
  expect(fetcher).toHaveBeenCalledTimes(4);
});

test("a failed title never enters the mounted cache", async () => {
  const cache = new TitleCache(base);
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("truncated"))
    .mockResolvedValueOnce(new Response(new Uint8Array(data)));
  const run = () => new LensQuery(base,[entry],cap,()=>vectors,fetcher,undefined,null,cache).next(new AbortController().signal);
  await expect(run()).rejects.toThrow();
  expect((await run()).rows).toHaveLength(2);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("bounded title reuse evicts the least recently accessed bytes, never partial objects", () => {
  const cache = new TitleCache(base);
  const object = (key: string) => ({key,bytes:400_000,rows:1});
  const bytes = new Uint8Array(400_000);
  for (const k of ["a","b"]) cache.remember("city",object(k),bytes);
  expect(cache.get("city",object("a"))).toBe(bytes);
  cache.remember("city",object("c"),bytes);
  expect(cache.has("city",object("b"))).toBe(false);
  expect(cache.has("city",object("a"))).toBe(true);
  cache.remember("city",object("d"),bytes.subarray(0,12));
  expect(cache.has("city",object("d"))).toBe(false);
});

test("an aborted in-flight query cannot cancel or replace another query's validated cache entry", async () => {
  const cache = new TitleCache(base);
  const first = new AbortController();
  const second = new AbortController();
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  const fetcher = vi.fn<typeof fetch>()
    .mockImplementationOnce((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {once:true});
      started();
    }))
    .mockResolvedValueOnce(new Response(new Uint8Array(data)));
  const query = () => new LensQuery(base,[entry],cap,()=>vectors,fetcher,undefined,null,cache);
  const old = query().next(first.signal);
  await pending;
  expect((await query().next(second.signal)).rows).toHaveLength(2);
  first.abort();
  await expect(old).rejects.toThrow("Aborted");
  expect((await query().next(second.signal)).rows).toHaveLength(2);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("tiny immutable objects also obey the mounted entry-count cap", () => {
  const cache = new TitleCache(base);
  const ref = (n: number) => ({key:String(n),bytes:1,rows:0});
  for (let n = 0; n < 65; n++) cache.remember("index",ref(n),Uint8Array.of(n));
  expect(cache.has("index",ref(0))).toBe(false);
  expect(cache.has("index",ref(1))).toBe(true);
  expect(cache.has("index",ref(64))).toBe(true);
});

test("a corrupt full-length response can be retried within the same headline selection", async () => {
  const cache = new TitleCache(base);
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(new Uint8Array(data.length)))
    .mockResolvedValueOnce(new Response(new Uint8Array(data)));
  const query = new LensQuery(base,[entry],cap,()=>vectors,fetcher,undefined,null,cache);
  const signal = new AbortController().signal;
  await expect(query.next(signal)).rejects.toThrow();
  expect(cache.has("city",ref)).toBe(false);
  expect((await query.next(signal)).rows).toHaveLength(2);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("topic matches count only in-ring identities and survive pagination", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(data)));
  const filtered = new LensQuery(base,[entry],cap,() => vectors,fetcher,undefined,null,undefined,"  MORNING   report ");
  const page = await filtered.next(new AbortController().signal);
  expect(page.rows.map(row => [row.title,row.copies])).toEqual([["Synthetic morning report",1]]);
  const absent = new LensQuery(base,[entry],cap,() => vectors,fetcher,undefined,null,undefined," .* ");
  expect((await absent.next(new AbortController().signal)).rows).toEqual([]);
});
