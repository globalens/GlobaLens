// now.json: the one data-plane object that changes in place (design note §6.1; written by the
// publisher, pull request 16, apps/worker/src/worker/manifest.py, VERSION 1). The shell reads it
// for the plain loading, failed and stale states; task 15's badge reads the same document.

export const NOW_VERSION = 1;

/** A stream is stale when its newest stamp is older than this (plan §4 "States": over 45 min). */
export const STALE_AFTER_MS = 45 * 60 * 1000;

export type StreamName = "english" | "translated";
const STREAMS: readonly StreamName[] = ["english", "translated"];

export interface StreamClock {
  stamp: number; // the newest published stamp, ms since the epoch
  listedAt: number | null; // Only the live pointer records when GDELT listed that file
}

export interface NowDoc {
  /** Delivered body bytes, present when the feed fetched the pointer. */
  bytes?: number;
  /** Optional display index tied to this exact immutable publication. */
  search?: string;
  /** Per-tab identity for history navigation between live and frozen editions. */
  frozen?: string;
  /** Already verified metadata fetched to reopen a shared immutable pass. */
  metadata?: ReadonlyMap<string,Record<string,unknown>>;
  seq: number;
  writtenAt: number;
  manifest: string;
  streams: Record<StreamName, StreamClock | null>;
}

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** Validate whole-second UTC timestamps and return milliseconds since the epoch. */
export function parseUtcTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !TIME.test(value)) return null;
  const ms = Date.parse(value);
  // Date.parse can roll invalid dates into the next month. Match the publisher's UTC seconds.
  return Number.isFinite(ms) && new Date(ms).toISOString().replace(".000Z", "Z") === value ? ms : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The word index of a day. An older one lacks the headlines without a town, so it is not used. */
export const SEARCH_FOLDER = "reader-search/v3/";

/** Read a parsed now.json, or null if it is not a version 1 document. */
export function parseNow(value: unknown): NowDoc | null {
  if (!isRecord(value) || value["v"] !== NOW_VERSION) return null;
  const seq = value["seq"];
  const writtenAt = parseUtcTimestamp(value["written_at"]);
  const manifest = value["manifest"];
  const streams = value["streams"];
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) return null;
  if (writtenAt === null || typeof manifest !== "string" || !isRecord(streams)) return null;
  const clocks = {} as Record<StreamName, StreamClock | null>;
  for (const name of STREAMS) {
    const clock = streams[name];
    if (clock === null || clock === undefined) {
      clocks[name] = null;
      continue;
    }
    if (!isRecord(clock)) return null;
    const stamp = parseUtcTimestamp(clock["stamp"]);
    const listedAt = parseUtcTimestamp(clock["listed_at"]);
    if (stamp === null || listedAt === null) return null;
    clocks[name] = { stamp, listedAt };
  }
  const hash = /^live\/dt=\d{4}-\d{2}-\d{2}\/manifest\/([a-f0-9]{32})\.json$/.exec(manifest)?.[1];
  const search = hash ? SEARCH_FOLDER + hash + "/" : null;
  return { seq, writtenAt, manifest, streams: clocks, ...(search && value["reader_search"] === search && {search}) };
}

/** The browser ignores a seq at or below one it has seen (design note §6.1). */
export function newer(seen: NowDoc | null, next: NowDoc): NowDoc {
  return seen && next.seq <= seen.seq ? seen : next;
}

export type Staleness =
  | { kind: "fresh" }
  | { kind: "gdelt"; streams: StreamName[]; since: number }
  | { kind: "paused"; since: number };

/**
 * Per stream, from the stream stamps of a fresh now.json; when now.json itself is older than the
 * same 45 minutes, publishing has paused instead (plan §4 "States").
 */
export function staleness(doc: NowDoc, nowMs: number): Staleness {
  if (nowMs - doc.writtenAt > STALE_AFTER_MS) return { kind: "paused", since: doc.writtenAt };
  const stale = STREAMS.filter((name) => {
    const clock = doc.streams[name];
    return clock !== null && nowMs - clock.stamp > STALE_AFTER_MS;
  });
  if (stale.length === 0) return { kind: "fresh" };
  const since = Math.min(...stale.map((name) => (doc.streams[name] as StreamClock).stamp));
  return { kind: "gdelt", streams: stale, since };
}

/** The time of the data a document points at: its newest stamp, else when it was written. */
export function lastDataTime(doc: NowDoc): number {
  const stamps = STREAMS.flatMap((name) => {
    const clock = doc.streams[name];
    return clock ? [clock.stamp] : [];
  });
  return stamps.length ? Math.max(...stamps) : doc.writtenAt;
}
