import { describe, expect, it } from "vitest";

import { loadPointWindow, type WindowPointRef } from "./point-window";
import { boundedBody, readNowResponse } from "./point-window-http";
import type { NowDoc } from "./now";

const base = "https://example.test/preview/data/";
const stamp = "2026-11-10T23:45:00Z";
const older = "2026-11-10T22:45:00Z";
function key(id: number, folder = "manifest", ext = "json"): string {
  return `live/dt=2026-11-10/${folder}/${id.toString(16).padStart(32, "0")}.${ext}`;
}
function pointer(seq = 1): NowDoc {
  return {
    seq,
    writtenAt: Date.parse(stamp),
    bytes: 250,
    manifest: key(seq),
    streams: {
      english: { stamp: Date.parse(stamp), listedAt: Date.parse(stamp) },
      translated: null,
    },
  };
}
function ref(id: number, rows = 1, bytes = 16, folder = "shards"): WindowPointRef {
  return {
    key: key(id, folder, "arrow"),
    rows,
    bytes,
    segments: { points: [0, bytes - 8], areas: [bytes - 8, 8] },
  };
}
const unit = (at: string, r: WindowPointRef, streams = ["english"]) => ({
  stamp: at,
  streams,
  points: r,
  titles: { country: { key: "never-fetch" } },
});
const pass = (now: NowDoc, open: object[], hour: string | null = null) => ({
  v: 1,
  seq: now.seq,
  written_at: stamp,
  hour,
  open,
});
const hour = (at: string, stamps: string[], r: WindowPointRef) => ({
  hour: at,
  stamps: { english: stamps },
  points: r,
  titles: { key: "never-fetch" },
});
function server(objects: Record<string, unknown>) {
  const seen: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    expect(url.startsWith(base)).toBe(true);
    const k = url.slice(base.length);
    seen.push(k);
    expect(init?.credentials).toBe("omit");
    expect(init?.redirect).toBe("error");
    const body = objects[k];
    if (body instanceof Response) return body;
    if (body === undefined) return new Response(null, { status: 404 });
    return new Response(typeof body === "number" ? new Uint8Array(body) : JSON.stringify(body));
  };
  return { fetcher, seen };
}
const decode = (data: Uint8Array, r: WindowPointRef) => {
  expect(data.length).toBe(r.bytes);
  return r.key;
};
function options(now: NowDoc) {
  return { base, now, maxPoints: 100_000, signal: new AbortController().signal, decode };
}

describe("the published point window", () => {
  it("reads at most two manifests, then newest-first whole shards for open and closed intervals", async () => {
    const now = pointer(),
      a = ref(10),
      b = ref(11, 2, 32, "hour");
    const m = pass(now, [unit(stamp, a)], key(80));
    const hm = { v: 1, cut: stamp, hours: [hour("2026-11-10T22:00:00Z", [older], b)] };
    const { fetcher, seen } = server({
      [now.manifest]: m,
      [key(80)]: hm,
      [a.key]: a.bytes,
      [b.key]: b.bytes,
    });
    const result = await loadPointWindow({ ...options(now), fetcher });
    expect(seen).toEqual([now.manifest, key(80), a.key, b.key]);
    expect(result.entries.map((e) => [e.data, e.stamps])).toEqual([
      [a.key, [stamp]],
      [b.key, [older]],
    ]);
    expect(result.pointRows).toBe(3);
    expect(result.limited).toBe(false);
    expect(result.bytesFetched).toBe(250 + JSON.stringify(m).length + JSON.stringify(hm).length + 48);
  });

  it("charges the real pointer, metadata and new bytes to each budget and reuses content-addressed data", async () => {
    const n1 = pointer(),
      n2 = pointer(2),
      a = ref(10, 1, 100_000),
      b = ref(11, 1, 149_900);
    const { fetcher, seen } = server({
      [n1.manifest]: pass(n1, [unit(older, a)]),
      [n2.manifest]: pass(n2, [unit(older, a), unit(stamp, b)]),
      [a.key]: a.bytes,
      [b.key]: b.bytes,
    });
    const first = await loadPointWindow({ ...options(n1), fetcher });
    const next = await loadPointWindow({ ...options(n2), fetcher, previous: first });
    expect(next.entries.map((e) => e.data)).toEqual([a.key]);
    expect(next.limited).toBe(true);
    expect(seen).toEqual([n1.manifest, a.key, n2.manifest]);
  });

  it("counts zero-point area-only objects, preserving contributions when identical bytes cover two streams", async () => {
    const n = pointer(),
      a = ref(10, 0),
      tooMany = ref(13, 100_001);
    const { fetcher, seen } = server({
      [n.manifest]: pass(n, [unit(stamp, a), unit(stamp, a, ["translated"]), unit(older, tooMany)]),
      [a.key]: 16,
    });
    const r = await loadPointWindow({ ...options(n), fetcher });
    expect(r.entries.map((e) => e.data)).toEqual([a.key, a.key]);
    expect(r.pointRows).toBe(0);
    expect(r.limited).toBe(true);
    expect(seen.filter((k) => k === a.key)).toHaveLength(1);
  });

  it("loads a common headline window before admitting any additional desktop points", async () => {
    const now = pointer();
    const newest = ref(10, 61_000), skippedOnPhone = ref(11, 55_000), olderFit = ref(12, 19_000);
    const manifest = pass(now, [unit(stamp,newest), unit("2026-11-10T23:30:00Z",skippedOnPhone), unit(older,olderFit)]);
    const {fetcher,seen} = server({[now.manifest]:manifest, [newest.key]:16, [skippedOnPhone.key]:16, [olderFit.key]:16});
    const phone = await loadPointWindow({...options(now),fetcher});
    const desktop = await loadPointWindow({...options(now),fetcher,maxPoints:300_000});
    expect(phone.pointRows).toBe(80_000);
    expect(desktop.pointRows).toBe(135_000);
    expect(desktop.sharedEntryCount).toBe(2);
    expect(desktop.entries.slice(0, desktop.sharedEntryCount)).toEqual(phone.entries);
    expect(desktop.entries[2]?.ref.key).toBe(skippedOnPhone.key);
    expect(seen).toEqual([now.manifest,newest.key,olderFit.key,now.manifest,newest.key,olderFit.key,skippedOnPhone.key]);
  });

  it("drops old hours, marks partially expired indivisible areas and treats empty windows as valid", async () => {
    const n = pointer(),
      stale = ref(11, 2, 32, "hour");
    const hours = [hour("2026-11-09T23:00:00Z", ["2026-11-09T23:30:00Z", "2026-11-09T23:45:00Z"], stale)];
    n.streams.english = { stamp: Date.parse("2026-11-10T23:30:00Z"), listedAt: n.writtenAt };
    const f = server({ [n.manifest]: pass(n, [], key(99)), [key(99)]: { v: 1, cut: stamp, hours } });
    const r = await loadPointWindow({ ...options(n), fetcher: f.fetcher });
    expect(r.entries).toEqual([]);
    expect(r.limited).toBe(true);
    const empty = await loadPointWindow({
      ...options(n),
      fetcher: server({ [n.manifest]: pass(n, []) }).fetcher,
    });
    expect(empty.limited).toBe(false);
    expect(empty.pointRows).toBe(0);
  });

  it("rejects overlapping coverage, unsafe keys, malformed segments and a pass for a different seq", async () => {
    const n = pointer(),
      a = ref(3);
    for (const manifest of [
      pass(n, [unit(stamp, a), unit(stamp, ref(4))]),
      pass(n, [unit(stamp, { ...a, key: "https://elsewhere.test/payload" })]),
      pass(n, [unit(stamp, { ...a, segments: { points: [0, 7], areas: [8, 8] } })]),
      pass(n, [], "../outside.json"),
      { ...pass(n, []), seq: 9 },
    ]) {
      const f = server({ [n.manifest]: manifest });
      await expect(loadPointWindow({ ...options(n), fetcher: f.fetcher })).rejects.toThrow();
      expect(f.seen).toEqual([n.manifest]);
    }
  });

  it("rejects short and oversized streamed shards and a cancelled request before decoding", async () => {
    const n = pointer(),
      a = ref(3);
    for (const bytes of [15, 17]) {
      const f = server({ [n.manifest]: pass(n, [unit(stamp, a)]), [a.key]: bytes });
      await expect(loadPointWindow({ ...options(n), fetcher: f.fetcher })).rejects.toThrow();
    }
    const stopped = AbortSignal.abort();
    await expect(
      loadPointWindow({ ...options(n), signal: stopped, fetcher: server({}).fetcher }),
    ).rejects.toThrow();
  });
});

it("measures the pointer's actual encoded body before parsing, even without a Content-Length", async () => {
  const n = pointer();
  const body = JSON.stringify({
    v: 1,
    seq: n.seq,
    written_at: stamp,
    manifest: n.manifest,
    streams: {},
    extra: "世界",
  });
  const doc = await readNowResponse(new Response(body), 150_000);
  expect(doc.bytes).toBe(new TextEncoder().encode(body).length);
  await expect(readNowResponse(new Response(body), 10)).rejects.toThrow();
});

it("charges pointer bytes before admitting a large cold shard", async () => {
  const now = pointer();
  const big = ref(11, 1, 1_499_900);
  const f = server({ [now.manifest]: pass(now, [unit(stamp, big)]) });
  const window = await loadPointWindow({ ...options(now), fetcher: f.fetcher });
  expect(window.entries).toEqual([]);
  expect(window.limited).toBe(true);
  expect(f.seen).toEqual([now.manifest]);
});

it("reuses the previous hourly index and loaded shard across accepted sequences", async () => {
  const first = pointer(),
    next = pointer(2),
    r = ref(11, 2, 32, "hour");
  const hourly = { v: 1, cut: stamp, hours: [hour("2026-11-10T22:00:00Z", [older], r)] };
  const f = server({
    [first.manifest]: pass(first, [], key(99)),
    [next.manifest]: pass(next, [], key(99)),
    [key(99)]: hourly,
    [r.key]: r.bytes,
  });
  const a = await loadPointWindow({ ...options(first), fetcher: f.fetcher });
  const b = await loadPointWindow({ ...options(next), previous: a, fetcher: f.fetcher });
  expect(b.entries[0]?.data).toBe(a.entries[0]?.data);
  expect(b.entries[0]?.titles).toEqual({ kind: "hour", ref: { key: "never-fetch" } });
  expect(f.seen).toEqual([first.manifest, key(99), r.key, next.manifest]);
  expect(await loadPointWindow({ ...options(first), previous: b, fetcher: f.fetcher })).toBe(b);
});

it("cancels the reader when accumulated chunks exceed the remaining budget", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(8));
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(boundedBody(new Response(body), 12)).rejects.toThrow(/budget/);
  expect(cancelled).toBe(true);
});

it("loads the selected historical hour even when the initial day's point cap excluded it", async () => {
  const now = pointer();
  const a = ref(1, 75_000), b = ref(2, 80_000);
  const {fetcher} = server({[now.manifest]:pass(now, [unit(stamp,a),unit(older,b)]), [a.key]:16,[b.key]:16});
  const day = await loadPointWindow({...options(now),fetcher});
  expect(day.entries.map(e => e.data)).toEqual([a.key]);
  const hourStart = Math.floor(Date.parse(older) / 3_600_000) * 3_600_000;
  const replay = await loadPointWindow({...options(now),fetcher,previous:day,selection:{at:hourStart,span:1}});
  expect(replay.entries.map(e => e.data)).toEqual([b.key]);
  expect(replay.limited).toBe(false);
  const latest = await loadPointWindow({...options(now),fetcher,previous:replay});
  expect(latest.entries.map(e => e.data)).toEqual([a.key]);
});
