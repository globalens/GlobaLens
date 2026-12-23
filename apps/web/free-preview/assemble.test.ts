import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

import { headersFor, parseHeadersFile } from "../scripts/lib/headers.ts";
import { readSiteConfig } from "../scripts/lib/site.ts";
import { assemble, MAX_FILE_BYTES, MAX_FILES, previewHeaders } from "./assemble.ts";
import { approvedDay, previewConfig, readEditionPin } from "./configure.ts";
import { PART_BYTES, partPath, storedPath } from "./parts.ts";
import { sampleDay, writeSample } from "./sample.ts";

const DAY = "2026-11-10";
const HASH = "c3".repeat(16);
const map = Buffer.from(Uint8Array.from({ length: PART_BYTES + 77 }, (_, i) => i % 253));
const sha256 = createHash("sha256").update(map).digest("hex");
const pin = { key: `basemap/${sha256.slice(0, 32)}.pmtiles`, sha256, bytes: map.length, minzoom: 0, maxzoom: 6 };
const siteHeaders = readFileSync(fileURLToPath(new URL("../public/_headers", import.meta.url)), "utf8");

let root = "";
const put = (path: string, body: string | Buffer) => {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body);
};
const run = (day = DAY) =>
  assemble({ site: join(root, "site"), edition: join(root, "edition"), out: join(root, "dist"), day, maps: [pin] });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "globalens-assemble-"));
  put("site/index.html", "<h1>GlobaLens</h1>");
  put("site/_headers", siteHeaders);
  put("edition/now.json", JSON.stringify({ streams: { english: null, translated: { stamp: `${DAY}T23:45:00Z` } } }));
  put(`edition/live/dt=${DAY}/titles/${HASH}.arrow`, "shard");
  put(`edition/reader-search/v3/${HASH}/rows-0.json`, "[]");
  put(`edition/${pin.key}`, map);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("the site, the day and the map in parts come out as static files", () => {
  put("dist/left-over.html", "from an earlier run");
  const { files } = run();
  expect(files).toBe(7);
  expect(readFileSync(join(root, "dist/index.html"), "utf8")).toContain("GlobaLens");
  expect(readFileSync(join(root, `dist/data/day/${DAY}/titles/${HASH}.arrow`), "utf8")).toBe("shard");
  expect(storedPath(`https://site.example/data/live/dt=${DAY}/titles/${HASH}.arrow`)).toBe(`https://site.example/data/day/${DAY}/titles/${HASH}.arrow`);
  const parts = [0, 1].map((part) => readFileSync(join(root, "dist", partPath(pin, part))));
  expect(parts.map((part) => part.length)).toEqual([PART_BYTES, 77]);
  expect(Buffer.concat(parts).equals(map)).toBe(true);
});

test("a bundle for another day, or with another map, is refused", () => {
  expect(() => run("2026-11-11")).toThrow(/shows 2026-11-10.*approved day is 2026-11-11/);
  put(`edition/${pin.key}`, "not the map");
  expect(() => run()).toThrow(/not the pinned map/);
});

test("a file the reader never asks for is refused, and so is a link", () => {
  put("edition/live/notes.txt", "working notes");
  expect(() => run()).toThrow(/does not use: live\/notes.txt/);
  rmSync(join(root, "edition/live/notes.txt"));
  symlinkSync(join(root, "site/index.html"), join(root, `edition/live/dt=${DAY}/titles/${"d4".repeat(16)}.arrow`));
  expect(() => run()).toThrow(/not a file/);
});

test("more files, or a bigger one, than Cloudflare's free plan takes is refused before the upload", () => {
  expect([MAX_FILES, MAX_FILE_BYTES]).toEqual([20_000, 26_214_400]);
  const pieces = { site: join(root, "site"), edition: join(root, "edition"), out: join(root, "dist"), day: DAY, maps: [pin] };
  expect(assemble({ ...pieces, maxFiles: 7 }).files).toBe(7);
  expect(() => assemble({ ...pieces, maxFiles: 6 })).toThrow(/7 files, over Cloudflare's 6/);
  const shard = join(root, `edition/live/dt=${DAY}/titles/${HASH}.arrow`);
  truncateSync(shard, MAX_FILE_BYTES);
  expect(run().files).toBe(7);
  truncateSync(shard, MAX_FILE_BYTES + 1);
  expect(() => run()).toThrow(/26214401 bytes, over Cloudflare's 25 MiB/);
});

test("the headers keep the site's rules, stay out of search engines and hold hashed data", () => {
  const rules = parseHeadersFile(previewHeaders(siteHeaders));
  const page = new Map(headersFor(rules, "/"));
  expect(page.get("X-Robots-Tag")).toBe("noindex");
  expect(page.get("Content-Security-Policy")).toBe("frame-ancestors 'none'");
  expect(new Map(headersFor(rules, "/data/now.json")).get("Cache-Control")).toBe("no-cache");
  for (const path of [`/data/reader-search/v3/${HASH}/rows-0.json`, partPath(pin, 0), `/data/day/${DAY}/hour/${HASH}.json`, `/data/day/${DAY}/titles/${HASH}.arrow`]) {
    expect(new Map(headersFor(rules, path)).get("Cache-Control")).toContain("immutable");
  }
  // Static hosting packs a file of no known type, and the reader refuses a packed headline file.
  const arrow = new Map(headersFor(rules, `/data/day/${DAY}/titles/${HASH}.arrow`));
  expect(arrow.get("Cache-Control")).toContain("no-transform");
  expect(arrow.get("Content-Type")).toBe("application/octet-stream");
});

test("what the page reads whole never starts the Worker, and what an open page still asks for does", () => {
  const { assets } = JSON.parse(readFileSync(fileURLToPath(new URL("wrangler.json", import.meta.url)), "utf8"));
  const counted = (path: string) => assets.run_worker_first.some((rule: string) => path.startsWith(rule.replace(/\*$/, "")));
  const live = `/data/live/dt=${DAY}/titles/${HASH}.arrow`;
  expect([partPath(pin, 0), storedPath(live), "/data/now.json"].map(counted)).toEqual([false, false, false]);
  expect([`/data/${pin.key}`, live].map(counted)).toEqual([true, true]);
});

test("the committed files name no day or a whole one, and a site that is not a preview", () => {
  const pin = readEditionPin();
  if (pin.day === null) expect(() => approvedDay(pin)).toThrow(/no approved day/);
  else expect(approvedDay(pin)).toBe(pin.day);
  expect(readSiteConfig().savedDay).toBeNull();
});

test("an approval needs a real day, the bundle's hash and its size", () => {
  const good = { day: DAY, sha256, bytes: 5 };
  expect(approvedDay(good)).toBe(DAY);
  for (const bad of [{ day: "2026-02-30" }, { day: "10 November" }, { sha256: null }, { sha256: "abc" }, { bytes: 0 }]) {
    expect(() => approvedDay({ ...good, ...bad })).toThrow();
  }
});

test("the preview reads its data from its own address and nowhere else", () => {
  const host = "globalens-preview.example.workers.dev";
  const config = previewConfig(readSiteConfig(), host, DAY);
  expect(config.production).toEqual({ site: host, dataPlane: `https://${host}/data/` });
  expect(config.savedDay).toBe(DAY);
  for (const bad of ["", "example.com", "a.workers.dev", "x.y.workers.dev/path", "x.y.workers.dev.evil.example"]) {
    expect(() => previewConfig(readSiteConfig(), bad, DAY)).toThrow(/not a workers.dev host/);
  }
});

test("a pull request's preview is the site with the invented day and no map", () => {
  writeSample(join(root, "sample"));
  const out = join(root, "sample-dist");
  const { files } = assemble({ site: join(root, "site"), edition: join(root, "sample"), out, day: sampleDay(), maps: [] });
  expect(files).toBeGreaterThan(5);
  expect(JSON.parse(readFileSync(join(out, "data/now.json"), "utf8"))).toHaveProperty("manifest");
  const host = "globalens-pr-7.example.workers.dev";
  expect(previewConfig(readSiteConfig(), host, sampleDay())).toMatchObject({ production: { site: host }, savedDay: sampleDay() });
});
