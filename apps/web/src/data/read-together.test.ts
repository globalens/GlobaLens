import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import type {NowDoc} from "./now";
import {loadPointWindow, type PointWindow, type WindowPointRef} from "./point-window";
import {ObjectGone} from "./point-window-http";
import {DayLimit, withinDayLimit} from "./day-limit";
import {SILENCE_MS} from "./read-together";

const base = "https://example.test/data/";
const key = (id: number, folder: string, ext: string) => `live/dt=2026-11-10/${folder}/${id.toString(16).padStart(32, "0")}.${ext}`;
const newest = "2026-11-10T23:45:00Z";
const now: NowDoc = {seq:1, writtenAt:Date.parse(newest), bytes:250, manifest:key(1, "manifest", "json"),
  streams:{english:{stamp:Date.parse(newest), listedAt:null}, translated:null}};
/** One file for each quarter of an hour, newest first. */
const refs = (bytes: number[]) => bytes.map((size, i): WindowPointRef =>
  ({key:key(10 + i, "shards", "arrow"), rows:1, bytes:size, segments:{points:[0, size - 8], areas:[size - 8, 8]}}));
const manifest = (files: WindowPointRef[]) => new Response(JSON.stringify({v:1, seq:1, written_at:newest, hour:null,
  open:files.map((points, i) => ({stamp:new Date(Date.parse(newest) - i * 900_000).toISOString().replace(".000", ""), streams:["english"], points, titles:{}}))}));

/** Answers the manifest at once, and hands every other request to `answer`. */
function load(files: WindowPointRef[], answer: (key: string, signal: AbortSignal) => Promise<Response>, {signal = new AbortController().signal,
  decode = (_: Uint8Array, ref: WindowPointRef): unknown => ref.key} = {}): Promise<PointWindow<unknown>> {
  const fetcher: typeof fetch = async (input, init) => {
    const name = String(input).slice(base.length);
    return name === now.manifest ? manifest(files) : withinDayLimit(await answer(name, init?.signal as AbortSignal), "2026-11-10");
  };
  return loadPointWindow({base, now, signal, maxPoints:100_000, decode, fetcher});
}
const untilAborted = (signal: AbortSignal) => new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error)));

beforeEach(() => { vi.useFakeTimers({toFake:["setTimeout", "clearTimeout", "setInterval", "clearInterval"]}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
/** MessageChannel is not faked, so give it real turns. */
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)); };

describe("the files of a window", () => {
  it("are all asked for before the first one has answered, and keep their order whichever comes first", async () => {
    const files = refs([16, 24, 32]), waiting = new Map<string, () => void>();
    const loading = load(files, name => new Promise(resolve => {
      waiting.set(name, () => resolve(new Response(new Uint8Array(files.find(file => file.key === name)?.bytes ?? 0))));
    }));
    await settle();
    expect([...waiting.keys()]).toEqual(files.map(file => file.key));
    for (const answer of [...waiting.values()].reverse()) { answer(); await settle(); }
    const window = await loading;
    expect(window.entries.map(entry => entry.data)).toEqual(files.map(file => file.key));
    expect(window.pointRows).toBe(3);
  });

  it("arrive on a line so slow that each of them takes longer than the wait for silence", async () => {
    // Twenty files of 75 kB on 400 kbit/s, each getting its share in turn: about 30 seconds in all.
    const files = refs(Array.from({length:19}, () => 75_000)), open: {left:number; to:ReadableStreamDefaultController<Uint8Array>}[] = [];
    const loading = load(files, async () => new Response(new ReadableStream<Uint8Array>({start(to) { open.push({left:75_000, to}); }})));
    const line = setInterval(() => {
      const next = open.shift();
      if (!next) return;
      const size = Math.min(5_000, next.left);
      next.to.enqueue(new Uint8Array(size));
      next.left -= size;
      if (next.left) open.push(next); else next.to.close();
    }, 100);
    await settle();
    await vi.advanceTimersByTimeAsync(27_000);
    await settle();
    expect(open.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(3_000);
    clearInterval(line);
    await settle();
    expect((await loading).entries).toHaveLength(19);
  });

  it("are given up when nothing at all comes for a while", async () => {
    const files = refs([16, 16]);
    const loading = load(files, async (name, signal) => name === files[0]?.key ? new Response(new Uint8Array(16)) : untilAborted(signal));
    const outcome = expect(loading).rejects.toMatchObject({name:"TimeoutError"});
    await settle();
    await vi.advanceTimersByTimeAsync(SILENCE_MS - 1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
  });

  it.each([[404, ObjectGone], [429, DayLimit]] as const)("stop together when one of them answers %i", async (status, kind) => {
    const files = refs([16, 16, 16]), stopped: string[] = [], decoded: string[] = [];
    const loading = load(files, (name, signal) => {
      if (name === files[1]?.key) return Promise.resolve(new Response(null, {status}));
      signal.addEventListener("abort", () => stopped.push(name));
      return untilAborted(signal);
    }, {decode:(_, ref) => { decoded.push(ref.key); }});
    await expect(loading).rejects.toThrow(kind);
    expect(stopped).toEqual([files[0]?.key, files[2]?.key]);
    expect(decoded).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stop together when the reader moves on, and none is decoded after that", async () => {
    const files = refs([16, 16]), abort = new AbortController(), decoded: string[] = [], signals: AbortSignal[] = [];
    const loading = load(files, async (_, signal) => { signals.push(signal); return new Response(new Uint8Array(16)); },
      {signal:abort.signal, decode:(_, ref) => { decoded.push(ref.key); abort.abort(); }});
    await expect(loading).rejects.toMatchObject({name:"AbortError"});
    await settle();
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(decoded).toEqual([files[0]?.key]);
  });

  it("decode one at a time, and only after the page had its turn", async () => {
    const files = refs([16, 16, 16]), decoded: string[] = [], turns: (() => void)[] = [];
    vi.stubGlobal("MessageChannel", class {
      port1 = {onmessage:() => {}, close() {}};
      port2 = {postMessage:() => { turns.push(() => this.port1.onmessage()); }};
    });
    const loading = load(files, async () => new Response(new Uint8Array(16)), {decode:(_, ref) => { decoded.push(ref.key); }});
    for (let n = 1; n <= files.length; n++) {
      await settle();
      expect(decoded).toEqual(files.slice(0, n).map(file => file.key));
      expect(turns).toHaveLength(1);
      turns.pop()?.();
    }
    expect((await loading).entries).toHaveLength(3);
  });
});
