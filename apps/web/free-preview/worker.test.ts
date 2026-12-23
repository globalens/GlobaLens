import { afterEach, describe, expect, test, vi } from "vitest";

import pins from "../../../packages/basemap/pins.json" with { type: "json" };
import { MAX_RANGE_BYTES, PART_BYTES, partCount, partPath, storedPath } from "./parts.ts";
import worker, * as main from "./worker.ts";

const SITE = "https://globalens-preview.example.workers.dev";
const TITLES = `/data/live/dt=2026-11-10/titles/${"a1".repeat(16)}.arrow`;
const HOUR = TITLES.replace("/titles/", "/hour/");
const MANIFEST = TITLES.replace("/titles/", "/manifest/").replace(".arrow", ".json");
const shard = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

/** The byte a synthetic map holds at an offset, so any slice can be checked without 45 MB. */
const byteAt = (offset: number) => (offset * 31 + (offset >> 8)) % 256;

function assets(overrides: Record<string, Uint8Array<ArrayBuffer> | null> = {}) {
  const asked: Request[] = [];
  const files = new Map<string, () => Uint8Array<ArrayBuffer> | null>([[storedPath(TITLES), () => shard], [storedPath(HOUR), () => shard], [storedPath(MANIFEST), () => new TextEncoder().encode("{}")]]);
  for (const pin of [pins.basemap, pins.geo]) {
    for (let part = 0; part < partCount(pin.bytes); part++) {
      files.set(partPath(pin, part), () => {
        const start = part * PART_BYTES;
        return Uint8Array.from({ length: Math.min(PART_BYTES, pin.bytes - start) }, (_, i) => byteAt(start + i));
      });
    }
  }
  for (const [path, body] of Object.entries(overrides)) files.set(path, () => body);
  const fetch = vi.fn(async (request: Request) => {
    asked.push(request);
    // As Cloudflare's static files do: a bare "=" is redirected to its encoded form.
    const url = new URL(request.url);
    if (url.pathname.includes("=")) return new Response(null, { status: 307, headers: { Location: url.pathname.replaceAll("=", "%3D") } });
    const body = files.get(decodeURIComponent(url.pathname))?.();
    return body ? new Response(body) : new Response("<h1>Page not found</h1>", { status: 404 });
  });
  return { asked, env: { ASSETS: { fetch } } };
}

const get = (path: string, range?: string, init: RequestInit = {}) =>
  new Request(SITE + path, { ...init, headers: range ? { Range: range } : {} });
const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

afterEach(() => vi.restoreAllMocks());

test("the main file exports its handler alone: the runtime refuses to start on anything else", () => {
  expect(Object.keys(main)).toEqual(["default"]);
});

describe("the map files, put back together from their parts", () => {
  const map = `/data/${pins.basemap.key}`;

  test.each([
    ["the header a map reader asks for first", 0, 16383],
    ["one byte", 5, 5],
    ["a range across two parts", PART_BYTES - 3, PART_BYTES + 4],
    ["a range that covers a whole part and both neighbours", PART_BYTES - 1, 2 * PART_BYTES],
    ["the end of the file", pins.basemap.bytes - 10, pins.basemap.bytes - 1],
  ])("%s", async (_, start, end) => {
    const { env, asked } = assets();
    const response = await worker.fetch(get(map, `bytes=${start}-${end}`), env);
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${pins.basemap.bytes}`);
    expect(response.headers.get("content-length")).toBe(String(end - start + 1));
    expect(response.headers.get("etag")).toBe(`"${pins.basemap.sha256.slice(0, 32)}"`);
    expect(await bytes(response)).toEqual(Uint8Array.from({ length: end - start + 1 }, (_, i) => byteAt(start + i)));
    expect(asked.length).toBe(Math.floor(end / PART_BYTES) - Math.floor(start / PART_BYTES) + 1);
  });

  test("a range past the end stops at the end, and one that starts there is refused", async () => {
    const { env } = assets();
    const size = pins.geo.bytes;
    const path = `/data/${pins.geo.key}`;
    const tail = await worker.fetch(get(path, `bytes=${size - 4}-${size + 900}`), env);
    expect(tail.headers.get("content-range")).toBe(`bytes ${size - 4}-${size - 1}/${size}`);
    const beyond = await worker.fetch(get(path, `bytes=${size}-`), env);
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get("content-range")).toBe(`bytes */${size}`);
  });

  test("the whole file, or a huge piece of it, is not served", async () => {
    const { env, asked } = assets();
    expect((await worker.fetch(get(map), env)).status).toBe(400);
    expect((await worker.fetch(get(map, `bytes=0-${MAX_RANGE_BYTES}`), env)).status).toBe(400);
    expect(asked).toEqual([]);
  });

  test("a missing or short part is an error, never wrong bytes", async () => {
    for (const body of [null, new Uint8Array(12)]) {
      const { env } = assets({ [partPath(pins.basemap, 0)]: body });
      const response = await worker.fetch(get(map, "bytes=0-99"), env);
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  test("a stored part and an unknown map are not the Worker's to answer", async () => {
    const { env, asked } = assets();
    for (const path of [partPath(pins.basemap, 0), storedPath(TITLES), `/data/basemap/${"0".repeat(32)}.pmtiles`]) {
      expect((await worker.fetch(get(path, "bytes=0-9"), env)).status).toBe(404);
    }
    expect(asked).toEqual([]);
  });
});

describe("headline shards", () => {
  test.each([["an open interval", TITLES], ["a closed hour", HOUR]])("a range of %s gets the 206 the reader insists on", async (_, path) => {
    const { env, asked } = assets();
    const response = await worker.fetch(get(path, "bytes=100-299"), env);
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 100-299/1000");
    expect(await bytes(response)).toEqual(shard.slice(100, 300));
    // The static files must be asked for the whole shard: they answer a Range with a 200.
    expect(asked[0]?.headers.get("range")).toBeNull();
  });

  test("a manifest is JSON at the address the reader asks for, with no redirect", async () => {
    const { env } = assets();
    const response = await worker.fetch(get(MANIFEST), env);
    expect([response.status, response.headers.get("content-type"), await response.text()]).toEqual([200, "application/json", "{}"]);
  });

  test("no range gives the whole shard, and HEAD gives its size", async () => {
    const { env } = assets();
    const whole = await worker.fetch(get(TITLES), env);
    expect([whole.status, (await bytes(whole)).length]).toEqual([200, 1000]);
    const head = await worker.fetch(get(TITLES, undefined, { method: "HEAD" }), env);
    expect([head.status, head.headers.get("content-length"), (await bytes(head)).length]).toEqual([200, "1000", 0]);
  });

  test("a redirect from the static files is not followed: the reader would refuse it", async () => {
    const { env, asked } = assets();
    env.ASSETS.fetch.mockImplementationOnce(async (request) => {
      asked.push(request);
      return new Response(null, { status: 307, headers: { Location: "/elsewhere" } });
    });
    const response = await worker.fetch(get(TITLES, "bytes=0-9"), env);
    expect(response.status).toBe(404);
    expect(asked.map((request) => request.redirect)).toEqual(["manual"]);
  });

  test("a shard that is not there is a plain 404, not the site's error page", async () => {
    const { env } = assets();
    const response = await worker.fetch(get(TITLES.replace("a1a1", "b2b2"), "bytes=0-9"), env);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("not found");
  });
});

test("every answer keeps out of search engines and refuses type guessing; writes are refused", async () => {
  const { env } = assets();
  const answers = [
    await worker.fetch(get(TITLES), env),
    await worker.fetch(get(TITLES, "bytes=0-9"), env),
    await worker.fetch(get("/data/live/anything"), env),
    await worker.fetch(new Request(SITE + TITLES, { method: "POST", body: "x" }), env),
  ];
  for (const response of answers) {
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  }
  expect(answers.at(-1)?.status).toBe(405);
});
