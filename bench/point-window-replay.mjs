// Usage: node bench/point-window-replay.mjs READER_CHECKOUT PRIVATE_SCENARIO_DIR
// The reader checkout contains the production point-window loader and the local static
// server from task 13. The private scenario comes from tests/pg/replay_late_writes.py.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [, , checkout, input] = process.argv;
if (!checkout || !input) throw new Error("Expected a reader checkout and a private replay directory");
const reader = resolve(checkout);
const data = join(resolve(input), "objects/cdn");
const snapshots = join(resolve(input), "snapshots");
const { serve } = await import(pathToFileURL(join(reader, "apps/web/scripts/serve.ts")).href);
const { chromium } = createRequire(join(reader, "apps/web/package.json"))("@playwright/test");
const { build } = createRequire(join(reader, "lab/p1-render/package.json"))("esbuild");
const names = (await readdir(snapshots))
  .filter((name) => /^\d+\.json$/.test(name))
  .sort((a, b) => parseInt(a) - parseInt(b));
assert.ok(names.length >= 2, "Expected a sequence of published pointers");
const digest = createHash("sha256");
for (const name of names) digest.update(await readFile(join(snapshots, name)));
const readerHead = execFileSync("git", ["-C", reader, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["-C", reader, "status", "--porcelain"]).length > 0;

// Run each pass with the previous frame. Independently count the decoded response bodies,
// including the pointer and manifests, even if the browser served them from its own cache.
// Validation of title index paths is a separate read and never enters the point budget.
const source = `
import { objectKey, readNowResponse, FIRST_LOAD_BYTES, UPDATE_BYTES } from "./apps/web/src/data/point-window-http";
import { loadPointWindow } from "./apps/web/src/data/point-window";
import { decodePointShard } from "./packages/lens/src/point-shard";
export async function measure(names) {
  const base = new URL("/data/", location.href).href;
  const signal = new AbortController().signal;
  const read = globalThis.fetch.bind(globalThis);
  let bodies = { metadata: 0, points: 0 };
  globalThis.fetch = async (...args) => {
    const response = await read(...args);
    if (!response.ok) throw new Error("Local object read failed");
    const length = (await response.clone().arrayBuffer()).byteLength;
    if (response.url.endsWith(".arrow")) bodies.points += length;
    else bodies.metadata += length;
    return response;
  };
  let previous;
  let maxCold = 0, coldSamples = 0, limited = 0, newestVisible = 0;
  let worst = { bytes: 0, metadata: 0, points: 0, seq: 0 };
  const indexes = new Set(), titles = new Set();
  for (const name of names) {
    bodies = { metadata: 0, points: 0 };
    const now = await readNowResponse(await fetch("/snapshots/" + name), FIRST_LOAD_BYTES);
    const settings = { now, decode: decodePointShard, signal, maxPoints: 100000, base };
    const frame = await loadPointWindow({ ...settings, previous });
    if (bodies.metadata + bodies.points !== frame.bytesFetched) throw new Error("Response byte mismatch");
    if (previous && frame.bytesFetched > worst.bytes) {
      worst = { bytes: frame.bytesFetched, ...bodies, seq: now.seq };
    }
    const latest = Math.max(...Object.values(now.streams).filter(Boolean).map(s => s.stamp));
    if (frame.entries.some(e => e.stamps.some(stamp => Date.parse(stamp) === latest))) newestVisible++;
    if (frame.limited) limited++;
    for (const entry of frame.entries) {
      const selector = entry.titles;
      let index = selector.index;
      const indexed = selector.kind === "hour";
      if (indexed) {
        const ref = selector.ref;
        const key = objectKey(ref.key, "hourIndex");
        if (indexes.has(key)) continue;
        const response = await read(new URL(key, base));
        const bytes = await response.arrayBuffer();
        if (!response.ok || bytes.byteLength !== ref.bytes) throw new Error("Title index size mismatch");
        index = JSON.parse(new TextDecoder().decode(bytes));
        indexes.add(key);
      }
      for (const value of [...Object.values(index.cells), index.country].filter(Boolean)) {
        titles.add(objectKey(value.key, indexed ? "hourTitles" : "titles"));
      }
    }
    if (!previous || now.seq % 12 === 0 || name === names.at(-1)) {
      const cold = await loadPointWindow(settings);
      maxCold = Math.max(maxCold, cold.bytesFetched);
      coldSamples++;
    }
    previous = frame;
  }
  if (worst.bytes > UPDATE_BYTES || maxCold > FIRST_LOAD_BYTES || newestVisible !== names.length)
    throw new Error("Point-window acceptance failed");
  return { passes: names.length, newestVisible, limited, worst, coldSamples, maxCold,
    finalRows: previous.pointRows, finalEntries: previous.entries.length, indexes: indexes.size,
    titleRefs: titles.size };
}`;
const root = await mkdtemp(join(tmpdir(), "globalens-point-window-"));
let server;
let browser;
try {
  await symlink(snapshots, join(root, "snapshots"), "dir");
  await writeFile(join(root, "index.html"), "<title>Point window replay</title>");
  await build({ stdin: { contents: source, resolveDir: reader, loader: "ts" }, bundle: true,
    format: "esm", target: "es2022", outfile: join(root, "probe.js") });
  server = serve({ root, data, port: 0 });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ args: ["--disable-background-networking"] });
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin);
  const result = await page.evaluate(async (files) => (await import("/probe.js")).measure(files), names);
  console.log(JSON.stringify({ ...result, pointersSha256: digest.digest("hex"), readerCommit: readerHead + (dirty ? "+dirty" : "") }));
} finally {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  await rm(root, { recursive: true, force: true });
}
