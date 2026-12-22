// The top bar keeps one height from the first paint until the data has arrived. When its clock's text
// wrapped onto a second row, the globe jumped down and up again while the page loaded.
import { expect, test, type Page } from "@playwright/test";

import { nowJson } from "./support";

const heights = (page: Page) => page.evaluate(() => {
  const bar = document.querySelector("header"), app = document.querySelector("[data-detent]");
  if (!bar || !app) throw new Error("missing the top bar");
  return { bar: bar.getBoundingClientRect().height, map: parseFloat(getComputedStyle(app).getPropertyValue("--gl-inset-top")) };
});

for (const width of [320, 390]) {
  test(`the top bar keeps its height while the page loads at ${width}px`, async ({ page, browser, baseURL }, info) => {
    test.skip(info.project.name !== "phone", "the bar only runs out of room on a phone");
    const viewport = { width, height: 844 };
    // What the server sends, as it stands until the scripts have run.
    const still = await browser.newContext({ javaScriptEnabled: false, viewport, ...(baseURL && { baseURL }) });
    const plain = await still.newPage();
    await plain.goto("/");
    const bar = await plain.locator("header").first().boundingBox();
    await still.close();
    expect(bar?.height).toBe(48);

    await page.setViewportSize(viewport);
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    await page.route("**/data/now.json", async route => {
      await held;
      await route.fulfill({ json: nowJson(Date.now()) });
    });
    await page.goto("/");
    const clock = page.locator("#data-clock-summary");
    // The search button works once the page is ready to use.
    await expect(page.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
    await expect(clock).toHaveAccessibleName("Data age unavailable");
    expect(await heights(page)).toEqual({ bar: 48, map: 48 });
    release();
    await expect(clock).toHaveAccessibleName(/^Data (under|\d)/);
    expect(await heights(page)).toEqual({ bar: 48, map: 48 });
  });
}
