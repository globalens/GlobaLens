import {readFileSync} from "node:fs";
import type {PointShardRef} from "@globalens/lens/point-shard";
import {afterEach, expect, test, vi} from "vitest";
import type {NowDoc} from "./now";
import {openPointDecoder} from "./point-decoder";
import {loadPointWindow} from "./point-window";

const fixtures = new URL("../../../../packages/lens/tests/fixtures/",import.meta.url);
const bytes = new Uint8Array(readFileSync(new URL("mixed.arrow",fixtures)));
const ref: PointShardRef = JSON.parse(readFileSync(new URL("point-shards.json",fixtures),"utf8")).mixed.ref;
afterEach(() => vi.unstubAllGlobals());

test("unavailable workers decode the original bytes without a second read",async () => {
  vi.stubGlobal("Worker",function BlockedWorker() { throw new DOMException("Worker blocked","SecurityError"); });
  const decoder = openPointDecoder(new AbortController().signal,vi.fn());
  expect((await decoder.decode(bytes,ref)).points.key).toEqual(Uint32Array.of(1,0x80000002));
  await expect(decoder.decode(bytes,{...ref,rows:8})).rejects.toThrow();
  decoder.close();
});

test("a worker load error falls back to local validation",async () => {
  class FailingWorker {
    onerror?: (event:Event)=>void;
    postMessage() { queueMicrotask(() => this.onerror?.(new Event("error"))); }
    terminate() {}
  }
  vi.stubGlobal("Worker",FailingWorker);
  const decoder = openPointDecoder(new AbortController().signal,vi.fn());
  expect((await decoder.decode(bytes,ref)).points.key).toEqual(Uint32Array.of(1,0x80000002));
  decoder.close();
});

test("a superseded worker read rejects before publishing its result",async () => {
  vi.stubGlobal("Worker",class { postMessage() {} terminate() {} });
  const abort = new AbortController();
  const remember = vi.fn();
  const decoder = openPointDecoder(abort.signal,remember);
  const read = decoder.decode(bytes,ref);
  abort.abort();
  await expect(read).rejects.toMatchObject({name:"AbortError"});
  expect(remember).not.toHaveBeenCalled();
  decoder.close();
});

/** Counts the workers that open, and those that close again. */
function countWorkers() {
  const seen = {opened:0, closed:0};
  vi.stubGlobal("Worker",class { constructor() { seen.opened++; } postMessage() {} terminate() { seen.closed++; } });
  return seen;
}

test.each([
  ["an empty window", () => Response.json({v:1, seq:7, written_at:"2026-11-14T12:05:00Z", open:[], hour:null})],
  ["a window that is gone", () => new Response(null,{status:404})],
])("%s opens no worker", async (_,answer) => {
  const workers = countWorkers();
  const fetched = vi.fn(async () => answer());
  vi.stubGlobal("fetch",fetched);
  const stamp = "2026-11-14T12:00:00Z";
  const now = {v:1, seq:7, manifest:`live/dt=2026-11-14/manifest/${"0".repeat(31)}7.json`, bytes:100,
    streams:{english:{stamp, listed_at:stamp}, translated:{stamp, listed_at:stamp}}} as unknown as NowDoc;
  const {signal} = new AbortController();
  const decoder = openPointDecoder(signal,vi.fn());
  const [result] = await Promise.allSettled([loadPointWindow({base:"https://data.example/", now, signal, maxPoints:100_000,
    decode:decoder.decode, fetcher:decoder.fetcher})]);
  decoder.close();
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject(answer().ok ? {status:"fulfilled", value:{entries:[]}} : {status:"rejected"});
  expect(workers).toEqual({opened:0, closed:0});
});

test("one worker starts while the first point file is still on its way", async () => {
  const workers = countWorkers();
  let arrive: (response:Response) => void = () => {};
  vi.stubGlobal("fetch",() => new Promise<Response>(resolve => { arrive = resolve; }));
  const decoder = openPointDecoder(new AbortController().signal,vi.fn());
  const shard = new URL(`https://data.example/live/dt=2026-11-14/points/${"0".repeat(32)}.arrow`);
  const first = decoder.fetcher(shard);
  expect(workers.opened).toBe(1);
  arrive(new Response());
  await first;
  void decoder.fetcher(shard);
  expect(workers.opened).toBe(1);
  decoder.close();
  expect(workers).toEqual({opened:1, closed:1});
});

test("a worker that failed stays closed", async () => {
  let opened = 0;
  vi.stubGlobal("Worker",class {
    onerror?: (event:Event)=>void;
    constructor() { opened++; }
    postMessage() { queueMicrotask(() => this.onerror?.(new Event("error"))); }
    terminate() {}
  });
  vi.stubGlobal("fetch",async () => new Response());
  const decoder = openPointDecoder(new AbortController().signal,vi.fn());
  await decoder.decode(bytes,ref);
  await decoder.fetcher("https://data.example/next.arrow");
  expect((await decoder.decode(bytes,ref)).points.key).toEqual(Uint32Array.of(1,0x80000002));
  expect(opened).toBe(1);
  decoder.close();
});
