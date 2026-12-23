// The plain P1 states (design note Q7; frame 2, column C), with the plan's copy.
import { expect, test, type Route } from "@playwright/test";

import { nowJson, serveNow, STRINGS, withoutWebGL2 } from "./support";

const panel = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "News from this area" });

test("an empty healthy manifest shows no city headlines", async ({ page }) => {
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  await expect(panel(page).getByRole("heading", {level:2})).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(panel(page).getByText("No headlines from here in this period.")).toBeVisible();
});

test("no data plane: the failed state, and Retry recovers", async ({ page }) => {
  let fail = true;
  await page.route("**/data/now.json", (route) =>
    fail
      ? route.fulfill({ status: 503, body: "" })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(nowJson(Date.now())) }),
  );
  await page.goto("/");
  await expect(panel(page).getByText(STRINGS.failed)).toBeVisible();
  // A first load that failed has no last good data to name.
  await expect(panel(page).getByText(/Showing data from/)).toHaveCount(0);
  fail = false;
  await panel(page).getByRole("button", { name: STRINGS.retry, exact: true }).click();
  await expect(panel(page).getByText(STRINGS.failed)).toHaveCount(0);
});

test("loading shows nothing for a second, then a skeleton", async ({ page }) => {
  const clock = Date.parse("2026-11-14T15:00:00Z");
  await page.clock.install({ time: clock - 60_000 });
  await page.clock.pauseAt(clock);
  const pending = Promise.withResolvers<Route>();
  await page.route("**/data/now.json", (route) => pending.resolve(route));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const request = await pending.promise;
  const skeleton = panel(page).locator("[aria-busy=true]");

  await page.clock.fastForward(999);
  await expect(skeleton).toHaveCount(0);
  await page.clock.fastForward(1);
  await expect(skeleton).toBeVisible();
  await request.fulfill({ json: nowJson(clock + 1000) });
  await expect(skeleton).toHaveCount(0);
});

test("a stalled refresh keeps the last good stamp and Retry receives newer data", async ({ page }) => {
  const start = Date.parse("2026-11-14T15:00:00Z");
  await page.clock.install({ time: start });
  let requests = 0;
  await page.route("**/data/now.json", (route) => {
    requests++;
    if (requests === 2) return; // Leave this request pending until the browser aborts it.
    const doc = nowJson(start, { stampAgo: requests === 1 ? 50 : 5, seq: requests });
    return route.fulfill({ json: { ...doc, seq: requests } });
  });
  await page.goto("/");
  await expect(panel(page).getByText(/since 16:10;/)).toBeVisible();
  await page.clock.fastForward(60_000);
  await expect.poll(() => requests).toBe(2);
  await page.clock.fastForward(10_000);
  await expect(panel(page).getByText(STRINGS.failed)).toBeVisible();
  await expect(panel(page).locator("time")).toHaveAttribute("datetime", "2026-11-14T14:10:00.000Z");
  await panel(page).getByRole("button", { name: STRINGS.retry, exact: true }).click();
  await expect(panel(page).getByText(STRINGS.failed)).toHaveCount(0);
  expect(requests).toBe(3);
});

test("stale over 45 minutes: the warning badge names the last stamp on the reader's clock", async ({ page }) => {
  const now = Date.parse("2026-11-14T14:50:00Z");
  await page.clock.setFixedTime(now);
  await serveNow(page, { body: nowJson(now, { stampAgo: 50, writtenAgo: 3 }) });
  await page.goto("/");
  await expect(panel(page).getByText("GDELT hasn’t published since 16:00; showing the last good data")).toBeVisible();
});

test("now.json itself over 45 minutes old: publishing has paused", async ({ page }) => {
  const now = Date.parse("2026-11-14T15:00:00Z");
  await page.clock.setFixedTime(now);
  await serveNow(page, { body: nowJson(now, { stampAgo: 70, writtenAgo: 50 }) });
  await page.goto("/");
  await expect(panel(page).getByText(STRINGS.paused)).toBeVisible();
});

test("no WebGL2: the SVG globe stays, and the panel says so", async ({ page }) => {
  await withoutWebGL2(page);
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  await expect(panel(page).getByText(STRINGS.noWebgl)).toBeVisible();
  await expect(page.locator("#gl-first-paint")).toBeVisible();
});

test("on a phone the drawer steps through its three detents", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the drawer is the phone layout");
  await page.emulateMedia({reducedMotion:"reduce"});
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  const drawer = panel(page);
  const handle = drawer.getByRole("button", {name: "More news", exact: true});
  const height = async () => (await drawer.boundingBox())?.height ?? 0;
  await expect.poll(height).toBeCloseTo(Math.round(844 * 0.31 / 2) * 2, 0);
  await handle.click();
  await expect.poll(height).toBeCloseTo(844 * 0.5, 0);
  await drawer.getByRole("button", {name: "More news", exact: true}).click();
  await expect.poll(async () => {
    const masthead = await page.getByRole("banner").boundingBox();
    const viewport = await page.evaluate(() => window.innerHeight);
    return masthead ? viewport - masthead.y - masthead.height - await height() : Infinity;
  }).toBeCloseTo(0, 0);
  await drawer.getByRole("button", {name: "More map", exact: true}).click();
  await expect.poll(height).toBeCloseTo(Math.round(844 * 0.31 / 2) * 2, 0);
});
