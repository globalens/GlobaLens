import { afterEach, expect, test, vi } from "vitest";
import { PINS, pinnedUrls } from "@globalens/basemap";
import { Protocol } from "pmtiles";

import { PART_BYTES, partCount, partPath } from "../../free-preview/parts";
import { MapParts, readMapsFromParts } from "./map-parts";

const SITE = "https://site.example", pin = PINS.geo;
const source = new MapParts(`${SITE}/data/${pin.key}`, pin);
const byteAt = (offset: number) => (offset * 31 + (offset >> 8)) % 256;
const slice = (start: number, end: number) => Uint8Array.from({ length: end - start }, (_, i) => byteAt(start + i));

/** The stored parts; `spoil` changes one answer. */
function host(spoil: (part: number, response: Response) => Response | Promise<Response> = (_, response) => response) {
  const asked: { path: string; init: RequestInit | undefined }[] = [];
  const paths = Array.from({ length: partCount(pin.bytes) }, (_, part) => partPath(pin, part));
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    const path = String(url).slice(SITE.length), part = paths.indexOf(path);
    asked.push({ path, init });
    return spoil(part, new Response(slice(part * PART_BYTES, Math.min((part + 1) * PART_BYTES, pin.bytes))));
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

test.each([
  ["the header", 0, 16_384, 1],
  ["one whole part", PART_BYTES, PART_BYTES, 1],
  ["a tile across two parts", PART_BYTES - 3, 10, 2],
  ["a tile over a whole part and both neighbours", PART_BYTES - 1, PART_BYTES + 2, 3],
  ["the end of the file", pin.bytes - 5, 5, 1],
  ["more than the file has", pin.bytes - 5, 500, 1],
])("%s comes out of whole static files", async (_, offset, length, reads) => {
  const asked = host();
  const { data } = await source.getBytes(offset, length);
  expect(new Uint8Array(data)).toEqual(slice(offset, Math.min(offset + length, pin.bytes)));
  expect(asked.map(({ path }) => path)).toEqual(
    Array.from({ length: reads }, (_, i) => partPath(pin, Math.floor(offset / PART_BYTES) + i)),
  );
  // Static hosting answers a range with the whole file, and counts nothing for it either way.
  for (const { init } of asked) expect(new Headers(init?.headers).has("Range")).toBe(false);
});

test("a missing, short or wrong part is an error, so the map changes to its other source", async () => {
  for (const spoilt of [new Response("<h1>Page not found</h1>", { status: 404 }), new Response(new Uint8Array(12)), new Response(new Uint8Array(PART_BYTES), { status: 503 })]) {
    host((part, response) => (part === 1 ? spoilt : response));
    await expect(source.getBytes(PART_BYTES - 3, 10)).rejects.toThrow();
  }
});

test("only a saved day reads its maps this way, and moving to another view keeps what was read", () => {
  const base = `${SITE}/data/`, { basemapUrl, geoUrl } = pinnedUrls(base);
  const live = new Protocol(), saved = new Protocol();
  readMapsFromParts(live, base, null);
  expect(live.tiles.size).toBe(0);
  readMapsFromParts(saved, base, "2026-11-10");
  const maps = [basemapUrl, geoUrl].map((url) => saved.get(url));
  expect(maps.map((map) => map?.source instanceof MapParts)).toEqual([true, true]);
  readMapsFromParts(saved, base, "2026-11-10");
  expect([basemapUrl, geoUrl].map((url) => saved.get(url))).toEqual(maps);
});

test("a tile that is no longer wanted stops its downloads", async () => {
  const asked = host();
  const stop = new AbortController();
  await source.getBytes(0, 10, stop.signal);
  expect(asked[0]?.init?.signal).toBe(stop.signal);
});
