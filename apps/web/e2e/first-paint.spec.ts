// The first paint (design note §3.1, §9 task 12; Q9): an SVG globe at the visitor's longitude,
// guessed from the time-zone offset, painted before React loads.
import { expect, test } from "@playwright/test";

import { visibleMap, serveNow, nowJson, withoutWebGL2 } from "./support";

for (const [zone, file, lon] of [
  ["Europe/Kyiv", "e030.svg", "30"],
  ["America/New_York", "w075.svg", "-75"],
  ["Asia/Tokyo", "e135.svg", "135"],
  ["Pacific/Honolulu", "w150.svg", "-150"],
] as const) {
  test.describe(`in ${zone}`, () => {
    test.use({ timezoneId: zone });

    test(`faces ${lon}°`, async ({ page }) => {
      const imageRequests: string[] = [];
      page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (/^\/globe\/[ew]\d{3}\.svg$/.test(path)) imageRequests.push(path);
      });
      await serveNow(page, { body: nowJson(Date.now()) });
      await page.goto("/");
      const globe = page.locator("#gl-first-paint");
      await expect(globe).toHaveAttribute("src", `/globe/${file}`);
      await expect.poll(() => globe.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.dataset["globeLon"])).toBe(lon);
      expect(imageRequests).toEqual([`/globe/${file}`]);
    });
  });
}

test("the SVG globe paints in under a second on a throttled phone-like connection and CPU", async ({ page, browserName }, info) => {
  test.skip(browserName !== "chromium", "CPU and network throttling need the Chrome DevTools Protocol");
  const cdp = await page.context().newCDPSession(page);
  // About a mid-range phone on fast 4G: 4x slower CPU, 150 ms latency, 9 Mbit/s down.
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: (9 * 1024 * 1024) / 8,
    uploadThroughput: (1.5 * 1024 * 1024) / 8,
  });
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  const painted = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { identifier: string; renderTime: number; loadTime: number })[]) {
            if (entry.identifier === "first-paint-globe") resolve(entry.renderTime || entry.loadTime);
          }
        }).observe({ type: "element", buffered: true });
      }),
  );
  info.annotations.push({ type: "SVG globe painted (ms after navigation start, throttled)", description: painted.toFixed(0) });
  console.log(`[${info.project.name}] SVG globe painted at ${painted.toFixed(0)} ms (4x CPU, 150 ms, 9 Mbit/s)`);
  expect(painted).toBeLessThan(1000);
});

test("the globe is centred in the area the panel or drawer leaves", async ({ page }) => {
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  const box = await page.locator("#gl-first-paint").boundingBox();
  if (!box) throw new Error("the globe image has no box");
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const visible = await visibleMap(page);
  expect(Math.abs(centre.x - visible.x)).toBeLessThan(1);
  expect(Math.abs(centre.y - visible.y)).toBeLessThan(1);
  // Include the SVG atmosphere so the initial whole planet fits above the newspaper.
  expect(box.height).toBeLessThanOrEqual(visible.height);
  expect(box.width).toBeLessThanOrEqual(visible.width);
});

// The hook task 13 crossfades into: when its first WebGL frame is drawn it calls setWebGL("ready"),
// which sets data-webgl="ready" on the globe layout. Here the attribute is set directly.
for (const motion of ["no-preference", "reduce"] as const) {
  test(`WebGL ready: the SVG globe fades out (${motion === "reduce" ? "a cut under reduced motion" : "400 ms"})`, async ({ page }) => {
    await withoutWebGL2(page);
    await page.emulateMedia({ reducedMotion: motion });
    await serveNow(page, { body: nowJson(Date.now()) });
    await page.goto("/");
    await expect(page.locator("[data-webgl]")).toHaveAttribute("data-webgl", "unavailable");
    const globe = page.locator("#gl-first-paint");
    await expect(globe).toHaveCSS("opacity", "1");
    const duration = await globe.evaluate((img) => getComputedStyle(img).transitionDuration);
    expect(duration.split(",")[0]?.trim()).toBe(motion === "reduce" ? "0s" : "0.4s");
    await page.evaluate(() => document.querySelector("[data-webgl]")?.setAttribute("data-webgl", "ready"));
    await expect(globe).toHaveCSS("opacity", "0");
    await page.evaluate(() => document.querySelector("[data-webgl]")?.setAttribute("data-webgl", "lost"));
    await expect(globe).toHaveCSS("opacity", "1");
  });
}

for (const size of [{width:844,height:390},{width:640,height:320}]) {
  test(`short landscape keeps the globe and its zoom buttons clear at ${size.width}×${size.height}`, async ({page}) => {
    await page.setViewportSize(size);
    await page.goto("/?ll=20,30");
    const zoom = page.getByRole("button",{name:"Zoom in",exact:true});
    await expect(zoom).toBeVisible();
    for (const button of [zoom,page.getByRole("button",{name:"Zoom out",exact:true})]) {
      expect(await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })).toBe(true);
    }
    const globe = await page.locator("#gl-first-paint").boundingBox();
    const canvas = await page.getByRole("region",{name:"Interactive globe"}).boundingBox();
    const reader = await page.getByRole("complementary",{name:"News from this area"}).boundingBox();
    const masthead = await page.locator("header").first().boundingBox();
    if (!globe || !canvas || !reader || !masthead) throw new Error("missing landscape layout");
    expect(globe.y).toBeGreaterThanOrEqual(masthead.y+masthead.height-1);
    expect(globe.y+globe.height).toBeLessThanOrEqual(size.height+1);
    expect(globe.x+globe.width).toBeLessThanOrEqual(reader.x+1);
    expect(canvas.y).toBeCloseTo(masthead.y+masthead.height,0);
    expect(canvas.x+canvas.width).toBeCloseTo(reader.x,0);
  });
}

test("opening the newspaper halfway keeps the radius clear of the phone zoom controls", async ({page}) => {
  await page.setViewportSize({width:390,height:664});
  await page.goto("/?ll=20,30");
  const radius = page.getByLabel("Reach of the ring", {exact:true});
  await expect(radius).toBeVisible();
  await page.getByRole("button",{name: "More news", exact: true}).click();
  await expect(radius).toContainText(/3,?000 km/);
  const zoom = await page.getByRole("button",{name:"Zoom out"}).boundingBox();
  const badge = await radius.locator("..").boundingBox();
  if (!zoom || !badge) throw new Error("Missing zoom control or radius");
  expect(badge.x+badge.width <= zoom.x || badge.y >= zoom.y+zoom.height ||
    badge.y+badge.height <= zoom.y || badge.x >= zoom.x+zoom.width).toBe(true);
  const area = await visibleMap(page);
  const globe = await page.locator("#gl-first-paint").boundingBox();
  expect(globe?.height).toBeLessThanOrEqual(area.height);
  await page.getByRole("button",{name:"More map",exact:true}).click();
  await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent","peek");
  await expect(page.getByRole("button",{name: "More news", exact: true})).toBeFocused();
});
