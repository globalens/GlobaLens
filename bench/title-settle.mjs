// See bench/README.md. The only server this benchmark starts is a disposable loopback origin.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serve } from "../apps/web/scripts/serve.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const web = createRequire(new URL("../apps/web/package.json", import.meta.url));
const spike = createRequire(new URL("../lab/p1-render/package.json", import.meta.url));
const { values } = parseArgs({ options: { data: {type:"string"}, ledger:{type:"string"}, production:{type:"boolean", default:false} } });
const synthetic = resolve(root, "apps/web/e2e/fixtures/lens-feed");
const data = values.data ? resolve(values.data) : synthetic;
if (values.production && data === synthetic) throw new Error("Pass a real frozen publisher directory with --production");
const snapshot = await readFile(join(data, "now.json"));
const dataset = "now-sha256:" + createHash("sha256").update(snapshot).digest("hex");
const { chromium } = web("@playwright/test");
const { build } = spike("esbuild");
const temp = await mkdtemp(join(tmpdir(), "globalens-title-settle-"));
let server, browser;
try {
  await build({
    entryPoints: [resolve(root, "bench/title-settle-client.ts")], outfile: join(temp, "query.js"),
    bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true,
  });
  await writeFile(join(temp, "index.html"), '<!doctype html><meta charset="utf-8"><title>Local title replay</title>');
  server = serve({ root: temp, data, port: 0 });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ args:["--disable-background-networking"] });
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin);
  const summary = await page.evaluate(async () => {
    const { measure } = await import("/query.js");
    return measure();
  });
  if (!snapshot.equals(await readFile(join(data, "now.json")))) throw new Error("The snapshot changed during the run");
  const { cohorts, ...settings } = summary;
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding:"utf8" }).trim();
  const commit = git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "+dirty" : "");
  const entries = Object.entries(cohorts).map(([cohort, stats]) => ({
    metric: "lens_cold_title_settle_" + cohort + "_decoded_bytes_p95", value: stats.decoded_body_bytes.p95,
    ci: null, unit: "bytes", commit, dataset_version: dataset, script: "bench/title-settle.mjs",
    ts: new Date().toISOString(), label: "measured", source: values.production ? "production" : "synthetic",
    detail: { ...settings, transport: "loopback HTTP with compressed JSON and identity Arrow", browser: "Chromium " + browser.version(), ...stats },
  }));
  const lines = entries.map(entry => JSON.stringify(entry)).join("\n") + "\n";
  process.stdout.write(lines);
  if (values.ledger) await appendFile(values.ledger, lines);
  if (entries.some(entry => entry.value > 250_000)) process.exitCode = 1;
} finally {
  await browser?.close();
  if (server) {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
  await rm(temp, { recursive: true, force: true });
}
