import {readFileSync} from "node:fs";
import type {PointShardRef} from "@globalens/lens/point-shard";
import {afterEach, expect, test, vi} from "vitest";
import {openPointDecoder} from "./point-decoder";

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
