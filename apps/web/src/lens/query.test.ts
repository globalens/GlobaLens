import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import { LensQuery } from "./query";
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
  expect(result.more).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("does not fetch a cell or a country shard for an empty cap", async () => {
  const fetcher=vi.fn<typeof fetch>();
  const far=createLensCap(180,0,.1);
  const query=new LensQuery(base,[entry],far,()=>vectors,fetcher);
  expect((await query.next(new AbortController().signal)).rows).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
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
  const query = new LensQuery(base, [hourly], cap, () => vectors, fetcher);
  const signal = new AbortController().signal;
  expect(await query.next(signal)).toEqual({ rows: [], more: true });
  expect((await query.next(signal)).rows.map(r => r.key)).toEqual([1, 3]);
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
  const query = new LensQuery(base, [hourly], cap, () => vectors, fetcher);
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
