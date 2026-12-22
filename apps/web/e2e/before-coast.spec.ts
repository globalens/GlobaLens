import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FIRST_LOAD_BYTES } from "../src/data/point-window-http";

const cases = [
  {name: "a nearby English original", center: "20.25,30.2", lang: "en", result: "original"},
  {name: "a different language", center: "20.25,30.2", lang: "ar", result: "empty"},
  {name: "a distant ring", center: "-30,-150", lang: "en", result: "empty"},
  {name: "country coverage away from the city", center: "20,-20", lang: "en", result: "country"},
  {name: "a partial point window", center: "20,-20", lang: "en", result: "limited"},
  {name: "unavailable coverage", center: "20.25,30.2", lang: "en", result: "unknown"},
] as const;

for (const {name, center, lang, result} of cases) {
  test(`the settled Lens distinguishes ${name} while map tiles are pending`, async ({page}) => {
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    const coast = Promise.withResolvers<undefined>();
    await page.route("**/*.pmtiles", async route => {
      await coast.promise;
      await route.continue();
    });
    if (result === "unknown") await page.route("**/shards/*.arrow", route => route.fulfill({status: 503}));
    if (result === "limited") {
      // A valid manifest that leaves too little of the first-load budget for the city's shard.
      const fixture = new URL("./fixtures/lens-feed/", import.meta.url);
      const pointer = JSON.parse(readFileSync(new URL("now.json", fixture), "utf8"));
      const body = readFileSync(new URL(pointer.manifest, fixture), "utf8").padEnd(FIRST_LOAD_BYTES - 2048, " ");
      const hash = createHash("sha256").update(body).digest("hex").slice(0, 32);
      const manifest = `live/dt=2026-11-30/manifest/${hash}.json`;
      await page.route("**/data/now.json", route => route.fulfill({json: {...pointer, manifest}}));
      await page.route("**/data/" + manifest, route => route.fulfill({contentType: "application/json", body}));
    }
    const original = page.getByRole("link", {name: "Synthetic city dispatch"});
    const empty = page.getByText("No headlines from here in this period.", {exact: true});
    const map = page.getByRole("region", {name: "Interactive globe"});
    const country = page.getByRole("button", {name: /Country/});
    try {
      await page.goto(`/?ll=${center}&z=4.5&lang=${lang}`);
      if (result === "original") await expect(original).toBeVisible({timeout: 15_000});
      if (result === "empty" || result === "country") await expect(empty).toBeVisible({timeout: 15_000});
      if (result === "limited") {
        await expect(page.getByText("No headlines from here among the reports loaded so far.")).toBeVisible({timeout: 15_000});
        await expect(empty).toHaveCount(0);
      }
      if (result === "unknown") {
        await expect(page.getByText("Couldn’t load the news for this time.")).toBeVisible({timeout: 15_000});
        await expect(empty).toHaveCount(0);
      }
      await expect(original).toHaveCount(result === "original" ? 1 : 0);
      await expect(page.getByText("No news from here in the last 24 hours.")).toHaveCount(0);
      await expect(country).toHaveCount(0);
      await expect(map).toHaveCount(0);
      await expect(page.getByLabel("Reach of the ring")).toHaveCount(0);
      await expect(page.getByRole("link", {name: "Protomaps"})).toHaveCount(0);
      await expect(page.locator("#gl-first-paint")).toHaveCSS("opacity", "1");
    } finally {
      coast.resolve(undefined);
    }
    await expect(map).toBeVisible({timeout: 15_000});
    await expect(original).toHaveCount(result === "original" ? 1 : 0);
    if (result === "original" || result === "country") await expect(country).toBeVisible();
  });
}
