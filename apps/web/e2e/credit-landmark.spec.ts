import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("map credits keep one named landmark and keyboard order at every drawer position", async ({page, isMobile}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.goto("/?ll=20,30&z=2");
  await expect(page.getByRole("link", {name: "Protomaps"})).toBeVisible({timeout: 15_000});
  const navigation = page.getByRole("navigation", {name: "Sources", exact: true});
  const urls = ["https://www.gdeltproject.org/", "https://www.naturalearthdata.com/", "https://protomaps.com/",
    "https://www.openstreetmap.org/copyright", "/attributions"];

  for (const position of isMobile ? ["peek", "half", "full"] : ["desktop"]) {
    await test.step(position, async () => {
      if (position === "half" || position === "full") {
        await page.getByRole("button", {name: "Show more of the list"}).press("Enter");
      }
      if (isMobile) await expect(page.locator(`[data-detent="${position}"]`)).toBeVisible();
      const scan = await new AxeBuilder({page}).withRules(["region"]).analyze();
      expect.soft(scan.violations.map(issue => [issue.id, issue.nodes.map(node => node.target)]), position).toEqual([]);
      await expect(navigation).toHaveCount(1);
      const links = navigation.getByRole("link");
      expect(await links.evaluateAll(elements => elements.map(el => el.getAttribute("href")))).toEqual(urls);
      await links.first().focus();
      for (let index = 0; index < urls.length; index++) {
        if (index) await page.keyboard.press("Tab");
        const link = links.nth(index);
        await expect(link).toBeFocused();
        expect(await link.evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
      }
      await page.keyboard.press("Shift+Tab");
      await expect(links.nth(urls.length - 2)).toBeFocused();
    });
  }
});

for (const viewport of [{width: 1024, height: 768}, {width: 768, height: 768},
  {width: 390, height: 844}, {width: 320, height: 568}, {width: 390, height: 390}]) {
  test(`the open map key leaves coordinates and credits clear at ${viewport.width}×${viewport.height}`, async ({page, isMobile}) => {
    const phone = viewport.width < 768;
    test.skip(phone !== isMobile, "use the matching browser profile");
    await page.setViewportSize(viewport);
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    await page.goto("/?ll=20,30&z=2");
    const credits = page.getByRole("navigation", {name: "Sources", exact: true});
    await expect(credits.getByRole("link", {name: "Protomaps"})).toBeVisible({timeout: 15_000});
    const summary = page.getByText("Map key", {exact: true});
    const key = summary.locator("..");
    if (phone) await summary.click();
    await expect(key).toHaveAttribute("open", "");
    const coordinates = page.getByLabel("Lens centre", {exact: true});
    const radius = page.getByLabel("Lens radius", {exact: true}).locator("..");
    await expect(coordinates).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const keyBox = await key.boundingBox();
    const coordinatesBox = await coordinates.boundingBox();
    const creditBox = await credits.boundingBox();
    const radiusBox = await radius.boundingBox();
    if (!keyBox || !coordinatesBox || !creditBox || !radiusBox) throw new Error("Expected visible map controls");
    const overlaps = (a: typeof keyBox, b: typeof keyBox) =>
      a.x < b.x + b.width && b.x < a.x + a.width &&
      a.y < b.y + b.height && b.y < a.y + a.height;

    expect.soft(overlaps(keyBox, creditBox)).toBe(false);
    expect.soft(overlaps(keyBox, coordinatesBox)).toBe(false);
    expect.soft(overlaps(coordinatesBox, creditBox)).toBe(false);
    expect.soft(overlaps(radiusBox, creditBox)).toBe(false);
    const mapStart = phone ? 0 : await page.getByRole("complementary").evaluate(panel => panel.getBoundingClientRect().right);
    for (const box of [keyBox, creditBox, coordinatesBox, radiusBox]) {
      expect.soft(box.x).toBeGreaterThanOrEqual(mapStart);
      expect.soft(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
  });
}
