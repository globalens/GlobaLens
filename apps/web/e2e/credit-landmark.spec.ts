import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("map credits keep one named landmark and keyboard order at every drawer position", async ({page, isMobile}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.goto("/?ll=20,30&z=2");
  await expect(page.getByRole("link", {name: "Protomaps"})).toBeVisible();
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
