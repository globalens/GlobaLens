// P1 §11 counts the pointer, manifests and point objects in the same transfer budget.
import { parseNow, type NowDoc } from "./now";

export const FIRST_LOAD_BYTES = 1_500_000;
export const UPDATE_BYTES = 150_000;

const FILE_TYPES = {
  manifest: ["manifest", "json"],
  shard: ["shards", "arrow"],
  hourPoints: ["hour", "arrow"],
  titles: ["titles", "arrow"],
  hourTitles: ["hour", "arrow"],
  hourIndex: ["hour", "json"],
} as const;

/** Accept only relative, immutable keys produced by worker.dataplane.object_key. */
export function objectKey(value: unknown, kind: keyof typeof FILE_TYPES): string {
  const match =
    typeof value === "string" &&
    /^live\/dt=\d{4}-\d{2}-\d{2}\/(\w+)\/[0-9a-f]{32}\.(json|arrow)$/.exec(value);
  const [folder, ext] = FILE_TYPES[kind];
  if (!match || match[1] !== folder || match[2] !== ext) throw new Error(`invalid ${kind} object key`);
  return value as string;
}

/** The data plane answered that it no longer has this object. */
export class ObjectGone extends Error {}

/** `heard` is called for each piece that arrives. */
export async function boundedBody(response: Response, limit: number, heard?: () => void): Promise<Uint8Array> {
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    throw new ObjectGone(`data plane returned HTTP ${response.status}`);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`data plane returned HTTP ${response.status} or no body`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    // Content-Length may be missing or describe a compressed transfer. Count delivered bytes too.
    if (Number(response.headers.get("Content-Length")) > limit) {
      throw new Error("data-plane object exceeds its byte budget");
    }
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      heard?.();
      size += value.byteLength;
      if (size > limit) throw new Error("data-plane object exceeds its byte budget");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const first = chunks[0];
  if (chunks.length === 1 && first) return first;
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export function readJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

export async function readNowResponse(response: Response, limit: number): Promise<NowDoc> {
  const bytes = await boundedBody(response, limit);
  const doc = parseNow(readJson(bytes));
  if (!doc) throw new Error("now.json is not a version 1 document");
  return { ...doc, bytes: bytes.length };
}
