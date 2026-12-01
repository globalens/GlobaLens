// Measure the built product on loopback. Only numeric timings, byte counts and hardware labels leave the page.
import { once } from "node:events";
import { appendFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { serve } from "./serve.ts";
import { payloads, percentiles } from "./lib/view-timing.ts";

const { values } = parseArgs({
  options: {
    data: { type: "string" },
    runs: { type: "string", default: "20" },
    cohort: { type: "string", default: "desktop" },
    ledger: { type: "string" },
    source: { type: "string" },
  },
});
const runs = Number(values.runs);
if (
  !values.data ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  runs > 100 ||
  !["desktop", "phone"].includes(values.cohort)
) {
  throw new Error(
    "Use --data <local replay directory> [--cohort desktop|phone] [--runs 1–100]",
  );
}
if (values.ledger && !["production", "synthetic"].includes(values.source)) {
  throw new Error(
    "Recording requires the fixture's --source production or synthetic",
  );
}
const phone = values.cohort === "phone";
const viewport = phone
  ? { width: 390, height: 844 }
  : { width: 1440, height: 900 };
const cpuRate = phone ? 6 : 1;
const root = fileURLToPath(new URL("../out/", import.meta.url));
const server = serve({ root, data: values.data, port: 0 });
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const pointerBytes = readFileSync(`${values.data}/now.json`);
function manifest(key) {
  if (!/^live\/dt=\d{4}-\d{2}-\d{2}\/manifest\/[a-f0-9]{32}\.json$/.test(key))
    throw new Error("Invalid local manifest reference");
  return JSON.parse(readFileSync(`${values.data}/${key}`, "utf8"));
}
const pass = manifest(JSON.parse(pointerBytes).manifest);
const hours = pass.hour ? manifest(pass.hour).hours : [];
const pointPaths = [...pass.open, ...hours].map(
  (ref) => `/data/${ref.points.key}`,
);
const samples = [];
const metrics = {
  svg: "view_svg_paint_ms",
  webglReady: "view_webgl_ready_ms",
  firstLinks: "view_first_linked_rows_ms",
  keyToRadiusCommit: "view_keyboard_radius_update_ms",
};
const dataset = createHash("sha256").update(pointerBytes).digest("hex");
let gpu, version;
try {
  for (let i = 0; i < runs; i++) {
    // Fresh browser, cache and GPU process for each pair; both visits share that pair's context.
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      args: [
        "--use-angle=metal",
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      ],
    });
    try {
      version = browser.version();
      const context = await browser.newContext({
        viewport,
        isMobile: phone,
        hasTouch: phone,
        deviceScaleFactor: phone ? 3 : 1,
        serviceWorkers: "block",
        timezoneId: "Europe/Kyiv",
        locale: "en-GB",
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.setBlockedURLs", { urls: ["https://*"] });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.name));
      await page.addInitScript(() => {
        performance.setResourceTimingBufferSize(5000);
        const sample = (window.__timings = {
          svg: 0,
          webglReady: 0,
          firstLinks: 0,
        });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            if (e.identifier === "first-paint-globe")
              sample.svg ||= e.renderTime;
        }).observe({ type: "element", buffered: true });
        const observer = new MutationObserver(() => {
          if (document.querySelector('[data-webgl="ready"]'))
            sample.webglReady ||= performance.now();
          if (
            document.querySelector('[aria-label="Headlines in the Lens"] li a')
          )
            sample.firstLinks ||= performance.now();
          if (sample.webglReady && sample.firstLinks) observer.disconnect();
        });
        observer.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["data-webgl"],
        });
      });
      for (const cache of ["cold", "warm"]) {
        await page.goto(`${origin}/?ll=50.45,30.52&z=4`, {
          waitUntil: "domcontentloaded",
        });
        await page.waitForFunction(
          () => Object.values(window.__timings).every((n) => n > 0),
          {},
          { timeout: 90000 },
        );
        await page.waitForFunction(() =>
          document.querySelector(
            '[aria-label="Headlines in the Lens"] [aria-busy="false"] li a',
          ),
        );
        const result = await page.evaluate(() => {
          const resources = performance
            .getEntriesByType("resource")
            .map((entry) => ({
              path: new URL(entry.name).pathname,
              encoded: entry.encodedBodySize,
              decoded: entry.decodedBodySize,
              transferred: entry.transferSize,
            }));
          const canvas = document.querySelector(".maplibregl-canvas");
          const gl = canvas.getContext("webgl2");
          const ext = gl?.getExtension("WEBGL_debug_renderer_info");
          return {
            ...window.__timings,
            resources,
            renderer: ext
              ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
              : "unreported",
            firstRows: document.querySelectorAll(
              '[aria-label="Headlines in the Lens"] li a',
            ).length,
          };
        });
        const bytes = payloads(result.resources, new Set(pointPaths));
        delete result.resources;
        gpu = result.renderer;
        delete result.renderer;
        if (phone) {
          await page
            .getByRole("button", { name: "Show more of the list" })
            .tap();
          await page.waitForSelector('[data-detent="half"]');
        }
        const radius = page.getByLabel("Lens radius");
        const before = await radius.innerText();
        await page.evaluate(() => {
          window.addEventListener(
            "keydown",
            () => {
              window.__keyStart = performance.now();
            },
            { capture: true, once: true },
          );
          const label = document.querySelector('[aria-label="Lens radius"]');
          const first = label.textContent;
          const observer = new MutationObserver(() => {
            if (label.textContent === first || window.__keyStart === undefined)
              return;
            window.__radiusCommit = performance.now() - window.__keyStart;
            observer.disconnect();
          });
          observer.observe(label, {
            subtree: true,
            childList: true,
            characterData: true,
          });
        });
        await page
          .getByRole("region", { name: "Interactive globe" })
          .press("[");
        await page.waitForFunction(() =>
          Number.isFinite(window.__radiusCommit),
        );
        if (
          (await radius.innerText()) === before ||
          Number(new URL(page.url()).searchParams.get("z")) <= 4
        )
          throw new Error("Radius shortcut did not settle");
        await page.keyboard.press("1");
        await page.waitForFunction(() => {
          const region = document.querySelector(
            '[aria-label="Headlines in the Lens"][data-language="en"]',
          );
          const links = region?.querySelectorAll('[aria-busy="false"] li a');
          return links?.length > 0 && [...links].every((a) => a.lang === "en");
        });
        if (errors.length)
          throw new Error("A browser error occurred during the sample");
        samples.push({
          cache,
          ...result,
          bytes,
          keyToRadiusCommit: await page.evaluate(() => window.__radiusCommit),
        });
      }
    } finally {
      await browser.close();
    }
  }
  const metadata = {
    cohort: values.cohort,
    viewport,
    cpuRate,
    deviceScaleFactor: phone ? 3 : 1,
    renderer: gpu,
    browser: version,
  };
  const statistics = {};
  for (const cache of ["cold", "warm"]) {
    const group = samples.filter((sample) => sample.cache === cache);
    const bodyBytes = {};
    for (const category of ["points", "titles", "fonts", "tiles", "scripts"]) {
      bodyBytes[category] = {};
      for (const dimension of ["decoded", "encoded", "cached", "requests"]) {
        bodyBytes[category][dimension] = percentiles(
          group.map((s) => s.bytes[category]?.[dimension] ?? 0),
        );
      }
    }
    statistics[cache] = {};
    for (const [field, metric] of Object.entries(metrics)) {
      const distribution = percentiles(group.map((sample) => sample[field]));
      statistics[cache][field] = distribution;
      if (values.ledger) {
        const commit = execFileSync("git", ["rev-parse", "HEAD"], {
          encoding: "utf8",
        }).trim();
        const line = {
          metric,
          unit: "ms",
          value: distribution.p95,
          ci: null,
          commit,
          dataset_version: `gkg-now-sha256:${dataset}`,
          script: "apps/web/scripts/measure-view.mjs",
          ts: new Date().toISOString(),
          label: "measured",
          source: values.source,
          detail: {
            ...metadata,
            cache,
            runs,
            statistic: "p95, nearest rank",
            distribution,
            transport: "loopback",
            ...(field === "svg" ? { resources: bodyBytes } : {}),
            min_link_count: Math.min(
              ...group.map((sample) => sample.firstRows),
            ),
          },
        };
        appendFileSync(values.ledger, JSON.stringify(line) + "\n");
      }
    }
  }
  console.log(
    JSON.stringify({ ...metadata, statistics, dataset, samples }, null, 2),
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}
