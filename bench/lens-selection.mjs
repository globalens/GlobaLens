// Offline page and worker. Only numerical results leave the private replay.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serve } from "../apps/web/scripts/serve.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({ options:{
  data:{type:"string"}, baseline:{type:"string"}, ledger:{type:"string"}, production:{type:"boolean"}, readout:{type:"boolean"},
} });
if (values.production && !values.data) throw new Error("Supply the frozen publisher directory with --data");
const data = resolve(values.data ?? join(root, "apps/web/e2e/fixtures/lens-feed"));
const snapshot = await readFile(join(data, "now.json"));
const dataset = "now-sha256:" + createHash("sha256").update(snapshot).digest("hex");
const { build } = createRequire(new URL("../lab/p1-render/package.json", import.meta.url))("esbuild");
const { chromium } = createRequire(new URL("../apps/web/package.json", import.meta.url))("@playwright/test");
const git = (...args) => execFileSync("git", args, {cwd:root, encoding:"utf8"}).trim();
const commit = git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "+dirty" : "");
const baseline = values.baseline ? git("rev-parse", "--verify", "--end-of-options", values.baseline + "^{commit}") : null;
const queryPath = "apps/web/src/lens/query.ts";
const source = baseline ? git("show", baseline + ":" + queryPath) : "export class LensQuery {}";
const temp = await mkdtemp(join(tmpdir(), "globalens-selection-"));
let server, browser;
try {
  await build({
    entryPoints:{ client:join(root, "bench/lens-selection-client.ts"), worker:join(root, "apps/web/src/lens/spatial.worker.ts") },
    outdir:temp, bundle:true, format:"esm", target:"es2022", minify:true,
    plugins:[{ name:"historical-query", setup(builder) {
      builder.onResolve({filter:/^selection-baseline$/}, () => ({path:"query", namespace:"snapshot"}));
      builder.onLoad({filter:/.*/, namespace:"snapshot"}, () => ({contents:source, loader:"ts", resolveDir:dirname(join(root, queryPath))}));
    } }],
  });
  await writeFile(join(temp, "index.html"), "<!doctype html><title>Local Lens selection replay</title>");
  server = serve({root:temp, data, port:0});
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({args:["--disable-background-networking"]});
  for (const [profile, rate, rows] of [["desktop",1,300000], ["phone",6,100000]]) {
    for (const method of (values.readout ? ["readout"] : [...(baseline ? ["baseline"] : []), "typed", "worker"])) {
      const page = await browser.newPage({serviceWorkers:"block"});
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", {rate});
      await page.goto(origin);
      const result = await page.evaluate(async ([rows, method]) => (await import("/client.js")).measure(rows, method), [rows, method]);
      const {cohorts, ...window} = result;
      const records = Object.entries(cohorts).map(([cohort, timing]) => ({
        metric:"lens_selection_" + method + "_" + profile + "_" + cohort.replace("/", "_") + "_p95",
        value:timing.p95, ci:null, unit:"ms", commit:method === "baseline" ? baseline : commit, dataset_version:dataset,
        script:"bench/lens-selection.mjs", ts:new Date().toISOString(), label:"measured", source:values.production ? "production" : "synthetic",
        detail:{ ...window, ...timing, samples:100, warmups:5, page_cpu_throttle:rate, browser:browser.version() },
      }));
      const lines = records.map(record => JSON.stringify(record)).join("\n") + "\n";
      process.stdout.write(lines);
      if (values.ledger) await appendFile(values.ledger, lines);
      await page.close();
    }
  }
  if (!snapshot.equals(await readFile(join(data, "now.json")))) throw new Error("Snapshot changed during the run");
} finally {
  await browser?.close();
  if (server) {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
  await rm(temp, {recursive:true, force:true});
}
