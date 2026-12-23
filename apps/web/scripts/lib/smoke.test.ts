import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

import { PINS } from "../../../../packages/basemap/src/pins.ts";
import { PART_BYTES, partCount, partPath, storedPath } from "../../free-preview/parts.ts";
import { policyFor, withMetaPolicy } from "./csp.ts";
import { headersFor, parseHeadersFile } from "./headers.ts";
import { smoke, type Target } from "./smoke.ts";

const SITE = "https://globalens.example.workers.dev";
const DATA = "https://pub-0123.r2.dev/";
const COMMIT = "ab".repeat(20);
const NOW = Date.parse("2026-12-21T12:00:00Z");
const TITLES = { key: `live/dt=2026-12-21/titles/${"a1".repeat(16)}.arrow`, bytes: 900 };
const KEEP = { "Cache-Control": "public, max-age=31536000, immutable" };
const rules = parseHeadersFile(readFileSync(fileURLToPath(new URL("../../public/_headers", import.meta.url)), "utf8"));

interface Options {
  data?: string;
  stamp?: string;
  /** Change an answer on its way out: how each check is made to fail. */
  spoil?: (path: string, response: Response) => Response | Promise<Response>;
  html?: (html: string) => string;
}

function host({ data = DATA, stamp = "2026-12-21T11:45:00Z", spoil = (_, r) => r, html = (h) => h }: Options = {}) {
  const connect = [new URL(data).origin];
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
  const answer = (url: URL, init?: RequestInit): Response => {
    const path = url.href.startsWith(data) ? url.href.slice(data.length) : null;
    if (path === null) {
      const known = ["/", "/stats", "/cost", "/attributions", "/privacy"].includes(url.pathname);
      const page = withMetaPolicy(`<html><head><meta charset="utf-8"/></head><body data-saved="2026-11-10">${COMMIT}</body></html>`, policyFor([], connect));
      return new Response(html(page), {
        status: known ? 200 : 404,
        headers: [...headersFor(rules, url.pathname), ["Content-Type", "text/html; charset=utf-8"], ["X-Robots-Tag", "noindex"]],
      });
    }
    const map = [PINS.basemap, PINS.geo].find((pin) => url.pathname.startsWith(partPath(pin, 0).slice(0, -8)));
    if (map) {
      const part = Number(url.pathname.slice(-8, -4));
      const body = new Uint8Array(part === partCount(map.bytes) - 1 ? map.bytes - part * PART_BYTES : PART_BYTES);
      if (part === 0) body.set([...new TextEncoder().encode("PMTiles"), 3]);
      return new Response(body, { headers: KEEP });
    }
    if (path === storedPath(TITLES.key)) return new Response(new Uint8Array(TITLES.bytes), { headers: KEEP });
    if (path === "now.json") return json({ manifest: "live/m.json", streams: { english: null, translated: { stamp } } });
    if (path === "live/m.json") return json({ hour: "live/h.json", open: [] });
    if (path === "live/h.json") return json({ hours: [{ titles: { key: "live/i.json", bytes: 1 } }] });
    if (path === "live/i.json") return json({ cells: { "7": TITLES }, country: null });
    const size = [PINS.basemap, PINS.geo, TITLES].find((file) => file.key === path)?.bytes;
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get("range") ?? "");
    if (!size || !range) return new Response("not found", { status: 404 });
    const [start, end] = [Number(range[1]), Number(range[2])];
    const body = new Uint8Array(end - start + 1);
    if (start === 0) body.set([...new TextEncoder().encode("PMTiles"), 3]);
    return new Response(body, {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${size}`, "Access-Control-Allow-Origin": SITE },
    });
  };
  return async (url: string, init?: RequestInit) => spoil(new URL(url).pathname, answer(new URL(url), init));
}

const live: Target = { site: SITE, data: DATA, connect: ["https://pub-0123.r2.dev"], commit: COMMIT, savedDay: null, maxAgeMinutes: 90 };
const failures = async (target: Target, options?: Options) =>
  (await smoke(target, host(options), NOW)).filter((check) => check.problem !== null).map((check) => `${check.name}: ${check.problem}`);

const headers = (response: Response, change: (headers: Headers) => void, status = response.status) => {
  const next = new Headers(response.headers);
  change(next);
  return new Response(response.body, { status, headers: next });
};

test("a healthy live site passes every check", async () => {
  expect(await failures(live)).toEqual([]);
  expect((await smoke(live, host(), NOW)).length).toBe(12);
});

test("a healthy saved day passes, on its own address", async () => {
  const data = `${SITE}/data/`;
  const saved: Target = { ...live, data, connect: [SITE], savedDay: "2026-11-10" };
  expect(await failures(saved, { data, stamp: "2026-11-10T23:45:00Z" })).toEqual([]);
  expect(await failures(saved, { data, stamp: "2026-12-21T11:45:00Z" })).toEqual([expect.stringMatching(/saved day in the data/)]);
  expect(await failures(saved, { data, stamp: "2026-11-10T23:45:00Z", html: (h) => h.replace("data-saved", "data-other") })).toEqual([
    expect.stringMatching(/does not name 2026-11-10/),
  ]);
  const spoil = (_: string, r: Response) => headers(r, (h) => h.delete("x-robots-tag"));
  expect(await failures(saved, { data, stamp: "2026-11-10T23:45:00Z", spoil })).toEqual([expect.stringMatching(/search engines are not told to stay away/)]);
});

test("a saved day whose static files are wrong is told apart from one that only answers ranges", async () => {
  const data = `${SITE}/data/`;
  const saved: Target = { ...live, data, connect: [SITE], savedDay: "2026-11-10" };
  const problems = (spoil: Options["spoil"]) => failures(saved, { data, stamp: "2026-11-10T23:45:00Z", ...(spoil && { spoil }) });
  const fixed = (path: string) => path.startsWith("/data/parts/") || path.startsWith("/data/day/");
  const names = [/^map parts: basemap/, /^map parts: place outlines/, /^whole headline files/].map((name) => expect.stringMatching(name));
  // The Worker's own 404, when a rule sends it what static hosting should answer; a short file; one to ask for again and again; one packed on the way.
  expect(await problems((p, r) => (fixed(p) ? new Response("not found", { status: 404 }) : r))).toEqual(names);
  expect(await problems((p, r) => (fixed(p) ? new Response(new Uint8Array(9), { headers: KEEP }) : r))).toEqual(names);
  expect(await problems((p, r) => (fixed(p) ? headers(r, (h) => h.set("cache-control", "no-cache")) : r))).toEqual(names);
  expect(await problems((p, r) => (fixed(p) ? headers(r, (h) => h.set("content-encoding", "gzip")) : r))).toEqual(names);
});

test("old news is told apart from a site at fault, because the version before would show it too", async () => {
  const faults = async (options: Options) => (await smoke(live, host(options), NOW)).filter((check) => check.problem !== null);
  // 90 minutes is the limit that site.yml sets.
  expect(await faults({ stamp: "2026-12-21T10:30:00Z" })).toEqual([]);
  expect(await faults({ stamp: "2026-12-21T10:29:00Z" })).toEqual([{ name: "fresh data", problem: expect.stringContaining("91 minutes"), news: true }]);
  // A pointer that cannot be read may be the site's fault: a wrong address, or a missing permission.
  const unreadable = await faults({ spoil: (p, r) => (p.endsWith("now.json") ? headers(r, () => {}, 500) : r) });
  expect(unreadable.length).toBeGreaterThan(0);
  expect(unreadable.filter((check) => check.news)).toEqual([]);
});

test.each<[string, Options, RegExp]>([
  ["old data", { stamp: "2026-12-21T10:00:00Z" }, /fresh data: the newest interval is 120 minutes old/],
  ["another build", { html: (h) => h.replace(COMMIT, "0".repeat(40)) }, /the build/],
  ["a third-party script", { html: (h) => h.replace("</body>", '<script src="https://cdn.example/x.js"></script></body>') }, /page \//],
  ["a lost header", { spoil: (_, r) => headers(r, (h) => h.delete("x-content-type-options")) }, /x-content-type-options/],
  ["a host that ignores ranges", { spoil: (p, r) => (p.endsWith(".pmtiles") ? headers(r, () => {}, 200) : r) }, /map ranges.*status 200/],
  ["a wrong range", { spoil: (p, r) => (p.endsWith(".arrow") ? headers(r, (h) => h.set("content-range", "bytes 0-1/2")) : r) }, /headline ranges/],
  ["no permission to read across hosts", { spoil: (p, r) => (p.endsWith(".pmtiles") ? headers(r, (h) => h.delete("access-control-allow-origin")) : r) }, /CORS/],
  ["a page in place of a 404", { spoil: (p, r) => (p === "/no-such-page" ? headers(r, () => {}, 200) : r) }, /unknown address/],
  ["a host that is down", { spoil: () => Promise.reject(new Error("connect refused")) }, /connect refused/],
])("it notices %s", async (_, options, expected) => {
  expect((await failures(live, options)).join("\n")).toMatch(expected);
});

test("a site with no data plane yet is checked on its pages alone", async () => {
  expect(await failures({ ...live, data: null })).toEqual([]);
});
