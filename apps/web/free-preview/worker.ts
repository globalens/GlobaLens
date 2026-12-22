// The free preview's only server code (ADR-0037). Pages and search are static files that never reach
// it. wrangler.json sends it the map files and everything under /data/live/, for two reasons:
//
// - the reader asks for byte ranges, and Cloudflare's static hosting answers with the whole file;
// - live files sit under `dt=<day>`, and static hosting redirects a path with a bare `=` to its
//   encoded form. The reader refuses redirects, as it should.
//
// It holds no key and no state, and reads nothing but the preview's own static files. The runtime
// takes every export of this file for a handler, so it exports nothing else.
import pins from "../../../packages/basemap/pins.json" with { type: "json" };
import { dataRange } from "../scripts/lib/data-range.ts";
import { MAX_RANGE_BYTES, PART_BYTES, partPath } from "./parts.ts";

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const MAPS = new Map([pins.basemap, pins.geo].map((pin) => [`/data/${pin.key}`, pin]));

// `_headers` covers static files only, so what this code answers names its own.
const COMMON = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

function plain(status: number, text: string, headers: Record<string, string> = {}): Response {
  return new Response(text, {
    status,
    headers: { ...COMMON, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

/** Headers for a file whose name is the hash of its bytes: it never changes, so keep it. */
function fileHeaders(path: string, length: number): Record<string, string> {
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\..*$/, "");
  return {
    ...COMMON,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Length": String(length),
    "Content-Type": path.endsWith(".json") ? "application/json" : "application/octet-stream",
    ETag: `"${name}"`,
  };
}

async function readMap(pin: { key: string; bytes: number }, start: number, end: number, origin: string, env: Env) {
  const body = new Uint8Array(end - start + 1);
  const first = Math.floor(start / PART_BYTES);
  const last = Math.floor(end / PART_BYTES);
  await Promise.all(
    Array.from({ length: last - first + 1 }, async (_, i) => {
      const part = first + i;
      const response = await env.ASSETS.fetch(new Request(origin + partPath(pin, part)));
      const bytes = new Uint8Array(await response.arrayBuffer());
      const partStart = part * PART_BYTES;
      const expected = Math.min(PART_BYTES, pin.bytes - partStart);
      if (response.status !== 200 || bytes.length !== expected) throw new Error(`map part ${part} is missing`);
      const from = Math.max(start, partStart);
      const to = Math.min(end, partStart + expected - 1);
      body.set(bytes.subarray(from - partStart, to - partStart + 1), from - start);
    }),
  );
  return body;
}

async function handle(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "read only", { Allow: "GET, HEAD" });
  const { origin, pathname } = new URL(request.url);
  const pin = MAPS.get(pathname);

  // Only the exact pinned names, and the day's hashed files: a stored part is not a public address.
  if (!pin && !/^\/data\/live\/dt=[\d-]{10}\/(?:titles|hour|shards|manifest)\/[a-f0-9]{32}\.(?:arrow|json)$/.test(pathname)) return plain(404, "not found");

  let whole: Uint8Array<ArrayBuffer> | undefined;
  if (!pin) {
    // A new request, so the browser's Range and validators don't reach the static files, for the
    // stored file's own encoded name, so they answer it and don't redirect.
    const stored = pathname.split("/").map(encodeURIComponent).join("/");
    const response = await env.ASSETS.fetch(new Request(origin + stored, { redirect: "manual" }));
    if (response.status !== 200) return plain(404, "not found");
    whole = new Uint8Array(await response.arrayBuffer());
  }
  const size = pin ? pin.bytes : (whole as Uint8Array).length;
  if (request.method === "HEAD") return new Response(null, { headers: fileHeaders(pathname, size) });

  const range = dataRange(request.headers.get("Range") ?? undefined, size);
  if (range === "unsatisfiable") return plain(416, "no such range", { "Content-Range": `bytes */${size}` });
  if (!range) {
    if (whole) return new Response(whole, { headers: fileHeaders(pathname, size) });
    return plain(400, "ask for a byte range of this file");
  }
  const { start, end } = range;
  const length = end - start + 1;
  if (pin && length > MAX_RANGE_BYTES) return plain(400, "ask for a smaller byte range of this file");
  const body = pin ? await readMap(pin, start, end, origin, env) : (whole as Uint8Array<ArrayBuffer>).subarray(start, end + 1);
  return new Response(body, {
    status: 206,
    headers: { ...fileHeaders(pathname, length), "Content-Range": `bytes ${start}-${end}/${size}` },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch {
      return plain(500, "this file could not be read");
    }
  },
};
