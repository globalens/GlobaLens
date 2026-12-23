// The free preview's address, answered by Cloudflare's own runtime (ADR-0037).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { PINS } from "@globalens/basemap";
import { partPath, storedPath } from "../free-preview/parts";
import { sampleDay } from "../free-preview/sample";
import { walk } from "../scripts/lib/files";
import { connectSources, readSiteConfig } from "../scripts/lib/site";
import { smoke } from "../scripts/lib/smoke";

const pointer = JSON.parse(readFileSync(new URL("../e2e/fixtures/lens-feed/now.json", import.meta.url), "utf8"));
const day = sampleDay();

test("the checks a deployed preview must pass, all but the label only its own build carries", async ({ baseURL }) => {
  const checks = await smoke({
    site: baseURL ?? "", data: `${baseURL}/data/`, connect: connectSources(readSiteConfig()), savedDay: day, maxAgeMinutes: 0,
  });
  expect(checks.length).toBe(14);
  expect(checks.filter(check => check.problem !== null)).toEqual([
    { name: "the saved day on the page", problem: `the front page does not name ${day}` },
  ]);
});

test("every live file of the day answers a range, wherever its manifest puts it", async ({ request }) => {
  const root = fileURLToPath(new URL("../e2e/fixtures/lens-feed/", import.meta.url));
  const files = walk(root).filter(file => file.startsWith("live/"));
  expect(files.length).toBeGreaterThan(1);
  const paths = files.map(file => `/data/${file}`);
  for (const path of paths) {
    const response = await request.get(path, { headers: { Range: "bytes=3-9" } });
    expect(response.status(), path).toBe(206);
    expect((await response.body()).equals(readFileSync(root + path.slice(6)).subarray(3, 10)), path).toBe(true);
  }
});

test("static data and pages keep their own rules, and the Worker answers a page from before", async ({ request }) => {
  const front = await request.get("/");
  expect(front.headers()["x-robots-tag"]).toBe("noindex");
  expect((await request.get("/data/now.json")).headers()["cache-control"]).toContain("no-cache");
  const manifest = await request.get(`/data/${pointer.manifest}`, { maxRedirects: 0 });
  expect(manifest.status()).toBe(200);
  expect(manifest.headers()["cache-control"]).toContain("immutable");
  const old = await request.get(`/data/${PINS.basemap.key}`, { headers: { Range: "bytes=0-7" } });
  expect([old.status(), (await old.body()).toString()]).toEqual([206, "PMTiles\u0003"]);
  // Static hosting gives the whole part whatever is asked for, and the Worker would give the range.
  for (const path of [partPath(PINS.basemap, 0), storedPath(`/data/${pointer.manifest}`)]) {
    const response = await request.get(path, { headers: { Range: "bytes=0-7" }, maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    expect(response.headers()["cache-control"], path).toContain("immutable");
  }
});
