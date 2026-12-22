import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openAbout, openList } from "./support";

const makers = ["https://www.gdeltproject.org/", "https://www.naturalearthdata.com/", "https://protomaps.com/",
  "https://www.openstreetmap.org/copyright"];
const pages = ["/attributions", "/stats", "/cost", "/privacy"];

// The makers of the data and the other pages stand in two places: in the sheet about the map and below the last headline.
test("the credits and the other pages are one named list each, in the sheet and at the end of the headlines", async ({page, isMobile}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.goto("/?ll=20,30&z=2");
  await expect(page.getByRole("region", {name: "Interactive globe"})).toBeVisible({timeout: 15_000});
  const sheet = await openAbout(page);
  await expect(sheet.getByRole("link", {name: "Protomaps"})).toBeVisible({timeout: 15_000});
  const check = async (place: typeof sheet, credits: string, others: string) => {
    for (const [name, urls] of [[credits, makers], [others, pages]] as const) {
      const links = place.getByRole("navigation", {name, exact: true}).getByRole("link");
      expect(await links.evaluateAll(all => all.map(el => el.getAttribute("href")))).toEqual(urls);
      await links.first().focus();
      for (let index = 0; index < urls.length; index++) {
        if (index) await page.keyboard.press("Tab");
        await expect(links.nth(index)).toBeFocused();
        await expect.poll(() => links.nth(index).evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
      }
    }
    const scan = await new AxeBuilder({page}).withRules(["region", "landmark-unique"]).analyze();
    expect.soft(scan.violations.map(issue => [issue.id, issue.nodes.map(node => node.target)])).toEqual([]);
  };
  await check(sheet, "Who made the data", "More about GlobaLens");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  if (isMobile) await openList(page);
  await check(page.getByRole("complementary", {name: "News from this area"}), "Sources", "Other pages");
});

test("the map says whose it is from the moment it shows, and folds that into the i button after five seconds", async ({page}) => {
  await page.goto("/?ll=20,30&z=2");
  const app = page.locator("[data-webgl]");
  const credit = page.getByRole("link", {name: "© OpenStreetMap", exact: true});
  await expect(app).toHaveAttribute("data-webgl", "ready", {timeout: 20_000});
  await expect(credit).toBeVisible();
  await expect(credit).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
  await page.waitForTimeout(5_000);
  await expect(credit).toBeVisible();
  await expect(credit).toBeHidden({timeout: 10_000});
  await expect((await openAbout(page)).getByRole("link", {name: "© OpenStreetMap contributors"})).toBeVisible();
});

for (const viewport of [{width: 1024, height: 768}, {width: 768, height: 768},
  {width: 390, height: 844}, {width: 320, height: 568}, {width: 390, height: 390}]) {
  test(`the sheet about the map fits, scrolls and closes at ${viewport.width}×${viewport.height}`, async ({page, isMobile}) => {
    test.skip((viewport.width < 768) !== isMobile, "use the matching browser profile");
    await page.setViewportSize(viewport);
    await page.goto("/?ll=20,30&z=2");
    await expect(page.getByRole("region", {name: "Interactive globe"})).toBeVisible({timeout: 15_000});
    const sheet = await openAbout(page);
    const box = await sheet.boundingBox();
    if (!box) throw new Error("Missing sheet");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    const last = sheet.getByRole("button", {name: "How fast the numbers follow the globe"});
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ratio: 1});
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("button", {name: "About this map"})).toBeFocused();
  });
}
