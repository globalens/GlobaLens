// CI runs both projects in Chrome. CDP throttles the page executing the actual numerical kernel.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import type { createLensCap, LensCap } from "@globalens/lens/cap";
import type { prepareReadout } from "@globalens/lens/readout";

function moduleUrl(file: string) {
  const source = readFileSync(new URL("../../../packages/lens/src/kernel/" + file, import.meta.url), "utf8");
  return "data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64");
}

test("the live ring readout fits one frame at the full point allowance", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const rate = phone ? 6 : 1, rows = phone ? 100_000 : 300_000;
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
  const result = await page.evaluate(async ({ readoutUrl, capUrl, rows }) => {
    const { prepareReadout: prepare } = await import(readoutUrl) as { prepareReadout: typeof prepareReadout };
    const { createLensCap: cap } = await import(capUrl) as { createLensCap: typeof createLensCap };
    const vectors = new Float32Array(3 * rows), lang = new Uint8Array(rows), outlet = new Uint32Array(rows);
    let seed = 221116;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    for (let row = 0; row < rows; row++) {
      // Alternate between a dense newsroom region and a globe-wide background.
      const lon = row % 2 ? random() * 4 - 2 : random() * 360 - 180;
      const lat = row % 2 ? random() * 4 - 2 : Math.asin(random() * 2 - 1) * 180 / Math.PI;
      vectors.set(cap(lon, lat, 0).center, 3 * row);
      lang[row] = Math.floor(random() * 65);
      outlet[row] = Math.floor(random() * 4096);
    }
    const start = performance.now();
    const read = prepare([{ vectors, lang, outlet }]);
    const setupMs = performance.now() - start;
    const elapsed: number[] = [];
    let hits = 0;
    for (let i = 0; i < 110; i++) {
      // Vary the centre, radius, and language as the user turns the globe.
      const angle = (i % 4 < 2 ? 3000 : 200) / 6371;
      const aperture: LensCap = cap(random() * 8 - 4, random() * 8 - 4, angle);
      const tick = performance.now();
      const count = read(aperture, i % 3 ? null : 0);
      const duration = performance.now() - tick;
      if (i >= 10) elapsed.push(duration);
      hits += count.reports;
    }
    elapsed.sort((a, b) => a - b);
    return { setupMs, p95: elapsed[94] as number, hits };
  }, { readoutUrl: moduleUrl("readout.ts"), capUrl: moduleUrl("cap.ts"), rows });
  console.log(JSON.stringify({ measure: "lens_readout", rows, cpuRate: rate, ...result }));
  expect(result.hits).toBeGreaterThan(rows);
  expect(result.p95).toBeLessThan(16);
});
