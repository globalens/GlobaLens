// The publisher (#16) emits an immutable pass manifest, an optional hourly manifest, and one
// Arrow object per entry. A combined object holds point and area tables; area counts represent
// the entire unit/hour, so an hour crossing the window boundary cannot be partially included.
import { editionEnd, HOUR, latestEdition, type Edition } from "../reader/edition";
import { dayFetch } from "./day-limit";
import { lastDataTime, parseUtcTimestamp, type NowDoc, type StreamName } from "./now";
import { FIRST_LOAD_BYTES, UPDATE_BYTES, boundedBody, objectKey, readJson } from "./point-window-http";
import { readTogether } from "./read-together";

export interface WindowPointRef {
  key: string;
  bytes: number;
  rows: number;
  segments: { points: [number, number]; areas: [number, number] };
}

export type WindowTitles = { kind: "unit"; index: unknown } | { kind: "hour"; ref: unknown };
interface Candidate {
  ref: WindowPointRef;
  stamps: string[];
  coverage: string[];
  earliestMs: number;
  latestMs: number;
  titles: WindowTitles;
}

export interface PointWindowEntry<T> {
  ref: WindowPointRef;
  stamps: readonly string[];
  titles: WindowTitles;
  data: T;
}

export interface PointWindow<T> {
  base: string;
  seq: number;
  selection?: Edition;
  /** UTC hours present in the published day, independent of the render cap. */
  hours?: readonly number[];
  hourlyCounts?: readonly number[];
  maxPoints: number;
  entries: readonly PointWindowEntry<T>[];
  /** Entries available to the common first headline pages on all viewports. */
  sharedEntryCount?: number;
  pointRows: number;
  /** Includes now.json and the metadata and shard bodies read for this pass. */
  bytesFetched: number;
  limited: boolean;
  /** The same immutable hourly index can be reused for all passes between hourly cuts. */
  hour: { key: string; candidates: Candidate[] } | null;
}

interface LoadOptions<T> {
  base: string;
  now: NowDoc;
  selection?: Edition;
  maxPoints: number;
  signal: AbortSignal;
  previous?: PointWindow<T> | null | undefined;
  decode: (bytes: Uint8Array, ref: WindowPointRef) => T | Promise<T>;
  fetcher?: typeof fetch;
}

const QUARTER = 15 * 60_000;
export const PHONE_POINT_LIMIT = 100_000;

const STREAMS = ["english", "translated"] as const;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid data-plane record");
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("invalid data-plane list");
  return value;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("invalid data-plane count");
  return value;
}

function stamp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/.test(value)) {
    throw new Error("invalid interval stamp");
  }
  const ms = Date.parse(value);
  if (ms % QUARTER !== 0 || new Date(ms).toISOString().replace(".000Z", "Z") !== value)
    throw new Error("invalid interval stamp");
  return value;
}

function segment(value: unknown): [number, number] {
  const pair = list(value);
  if (pair.length !== 2) throw new Error("invalid point-shard segment");
  return [count(pair[0]), count(pair[1])];
}

function pointRef(value: unknown, kind: "shard" | "hourPoints"): WindowPointRef {
  const r = record(value);
  const bytes = count(r.bytes);
  const segments = record(r.segments);
  const points = segment(segments.points);
  const areas = segment(segments.areas);
  if (
    points[0] !== 0 ||
    points[1] === 0 ||
    areas[0] !== points[1] ||
    areas[1] === 0 ||
    areas[0] + areas[1] !== bytes
  ) {
    throw new Error("point-shard segments do not cover the object");
  }
  return { key: objectKey(r.key, kind), bytes, rows: count(r.rows), segments: { points, areas } };
}

function openUnit(value: unknown): Candidate {
  const unit = record(value);
  const at = stamp(unit.stamp);
  const streams = list(unit.streams);
  if (!streams.length || streams.some((s) => !STREAMS.includes(s as StreamName)))
    throw new Error("invalid unit streams");
  return {
    ref: pointRef(unit.points, "shard"),
    stamps: [at],
    earliestMs: Date.parse(at),
    latestMs: Date.parse(at),
    coverage: streams.map((s) => at + "/" + String(s)),
    titles: { kind: "unit", index: unit.titles },
  };
}

function closedHour(value: unknown): Candidate {
  const hour = record(value);
  const at = stamp(hour.hour);
  if (!at.endsWith(":00:00Z")) throw new Error("invalid hour start");
  const streams = record(hour.stamps);
  if (Object.keys(streams).some((s) => !STREAMS.includes(s as StreamName)))
    throw new Error("invalid hourly streams");
  const stamps = new Set<string>();
  const coverage: string[] = [];
  for (const stream of STREAMS) {
    for (const time of list(streams[stream] ?? [])) {
      const t = stamp(time);
      if (at.slice(0, 13) !== t.slice(0, 13)) throw new Error("stamp falls outside its hour");
      stamps.add(t);
      coverage.push(t + "/" + stream);
    }
  }
  if (!coverage.length) throw new Error("empty hourly point reference");
  const times = [...stamps].map((t) => Date.parse(t));
  return {
    ref: pointRef(hour.points, "hourPoints"),
    earliestMs: Math.min(...times),
    latestMs: Math.max(...times),
    stamps: [...stamps].sort(),
    coverage,
    titles: { kind: "hour", ref: hour.titles },
  };
}

function sameRef(a: WindowPointRef, b: WindowPointRef): boolean {
  return a.bytes === b.bytes && a.rows === b.rows && a.segments.points[1] === b.segments.points[1];
}

/** Restore a published window from the same immutable pass and hour manifests the live
 * reader uses. Feed listing times exist only in now.json and stay unknown here. */
export async function readSharedPass(base:string, key:string, signal:AbortSignal): Promise<NowDoc> {
  const metadata = new Map<string,Record<string,unknown>>();
  let bytes = 0;
  async function read(path:string) {
    const safe = objectKey(path,"manifest");
    const response = await dayFetch(new URL(safe,base),{credentials:"omit",redirect:"error",signal});
    const body = await boundedBody(response,FIRST_LOAD_BYTES - bytes);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(body)));
    const prefix = Array.from(hash.subarray(0,16),b => b.toString(16).padStart(2,"0")).join("");
    if (!safe.endsWith("/"+prefix+".json")) throw new Error("Shared metadata digest mismatch");
    bytes += body.byteLength;
    const doc = record(readJson(body));
    if (doc.v !== 1) throw new Error("Unsupported shared metadata");
    metadata.set(path,doc);
    return doc;
  }
  const pass = await read(key);
  const writtenAt = parseUtcTimestamp(pass.written_at);
  if (writtenAt === null) throw new Error("Invalid shared edition timestamp");
  const candidates = list(pass.open).map(openUnit);
  if (pass.hour !== null) {
    const hour = await read(objectKey(pass.hour,"manifest"));
    candidates.push(...list(hour.hours).map(closedHour));
  }
  const streams:NowDoc["streams"] = {english:null, translated:null};
  for (const candidate of candidates) {
    for (const identity of candidate.coverage) {
      const [at,name] = identity.split("/");
      const stream = name as StreamName;
      const stampMs = Date.parse(at as string);
      if (!streams[stream] || stampMs > streams[stream].stamp) streams[stream] = {stamp:stampMs,listedAt:null};
    }
  }
  return {seq:count(pass.seq), writtenAt, manifest:key, streams, bytes, metadata};
}

export async function loadPointWindow<T>(options: LoadOptions<T>): Promise<PointWindow<T>> {
  const { base, now, signal, maxPoints, decode, fetcher = dayFetch } = options;
  signal.throwIfAborted();
  if (!base.endsWith("/")) throw new Error("data-plane base needs a trailing slash");
  if (count(maxPoints) > 300_000) throw new Error("render budget exceeds the desktop cap");
  const previous = options.previous?.base === base ? options.previous : undefined;
  const selection = options.selection ?? latestEdition;
  const oldSelection = previous?.selection ?? latestEdition;
  const sameWindow = selection.at === oldSelection.at && selection.span === oldSelection.span;
  if (previous && sameWindow && (previous.seq > now.seq || (previous.seq === now.seq && previous.maxPoints === maxPoints)))
    return previous;
  const budget = previous && sameWindow ? UPDATE_BYTES : FIRST_LOAD_BYTES;
  let bytesFetched = count(now.bytes);
  if (bytesFetched > budget) throw new Error("now.json exceeds the point-window budget");

  async function read(objectKey: string, limit: number): Promise<Uint8Array> {
    signal.throwIfAborted();
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const response = await fetcher(new URL(objectKey, base), {
      signal: requestSignal,
      credentials: "omit",
      redirect: "error",
    });
    const bytes = await boundedBody(response, Math.min(limit, budget - bytesFetched));
    signal.throwIfAborted();
    bytesFetched += bytes.length;
    return bytes;
  }
  async function metadata(objectKey: string): Promise<Record<string, unknown>> {
    const restored = now.metadata?.get(objectKey);
    if (restored) return restored;
    const doc = record(readJson(await read(objectKey, budget)));
    if (doc.v !== 1) throw new Error("unsupported point manifest version");
    return doc;
  }

  const pass = await metadata(objectKey(now.manifest, "manifest"));
  if (pass.seq !== now.seq) throw new Error("point manifest does not match now.json seq");
  const candidates = list(pass.open).map(openUnit);
  let hour: PointWindow<T>["hour"] = null;
  if (pass.hour !== null) {
    const hourKey = objectKey(pass.hour, "manifest");
    hour =
      previous?.hour?.key === hourKey
        ? previous.hour
        : {
            key: hourKey,
            candidates: list((await metadata(hourKey)).hours).map(closedHour),
          };
    candidates.push(...hour.candidates);
  }

  const covered = new Set<string>();
  for (const candidate of candidates) {
    for (const interval of candidate.coverage) {
      if (covered.has(interval)) throw new Error("overlapping point-shard stream and stamp");
      covered.add(interval);
    }
  }
  candidates.sort((a, b) => b.latestMs - a.latestMs);
  const latest = lastDataTime(now);
  const end = editionEnd(latest, selection.at);
  const cutoff = end - selection.span * HOUR;
  const counts = new Map<number,number>();
  for (const candidate of candidates) {
    if (candidate.latestMs <= latest - 24 * HOUR) continue;
    const hourStart = Math.floor(candidate.latestMs / HOUR) * HOUR;
    counts.set(hourStart,(counts.get(hourStart) ?? 0) + candidate.ref.rows);
  }
  const hours = [...counts.keys()].sort((a,b) => a-b);
  const hourlyCounts = hours.map(hour => counts.get(hour) ?? 0);
  const cache = new Map((previous?.entries ?? []).map((entry) => [entry.ref.key, entry]));
  // The manifest names the rows and bytes of every file, so the choice needs none of them.
  const chosen: Candidate[] = [];
  const missing = new Map<string, WindowPointRef>();
  let pointRows = 0;
  let limited = false;
  const eligible: Candidate[] = [];
  for (const candidate of candidates) {
    const newest = candidate.latestMs;
    if (newest > latest) throw new Error("point stamp is newer than the feed");
    if (newest <= cutoff || newest > end) continue;
    if (candidate.earliestMs <= cutoff) limited = true;
    else eligible.push(candidate);
  }
  function admit(available: readonly Candidate[], maxRows: number) {
    const skipped: Candidate[] = [];
    for (const candidate of available) {
      const {ref} = candidate;
      const known = cache.get(ref.key)?.ref ?? missing.get(ref.key);
      if (known && !sameRef(known, ref)) throw new Error("inconsistent immutable point reference");
      if (pointRows + ref.rows > maxRows || (!known && ref.bytes > budget - bytesFetched)) {
        skipped.push(candidate);
        continue;
      }
      if (!known) {
        missing.set(ref.key, ref);
        bytesFetched += ref.bytes;
      }
      chosen.push(candidate);
      pointRows += ref.rows;
    }
    return skipped;
  }
  // A desktop loads the same first window, then uses any remaining budget for older material.
  const skipped = admit(eligible, Math.min(maxPoints, PHONE_POINT_LIMIT));
  const sharedEntryCount = chosen.length;
  const omitted = maxPoints > PHONE_POINT_LIMIT ? admit(skipped, maxPoints) : skipped;
  const loaded = await readTogether([...missing.values()], {base, signal, fetcher, decode});
  const entries = chosen.map(({ref, stamps, titles}): PointWindowEntry<T> => {
    const cached = cache.get(ref.key);
    return {ref, stamps, titles, data: cached ? cached.data : loaded.get(ref.key) as T};
  });
  return { base, seq: now.seq, selection, hours, hourlyCounts, maxPoints, entries, sharedEntryCount,
    pointRows, bytesFetched, limited: limited || omitted.length > 0, hour };
}
