// Light means attention (ADR-0041): on the finished page, a more covered place is never dimmer.
import { expect, test, type Page } from "@playwright/test";

/** The light added around a point, over the darkness beside it. */
async function lightAt(page: Page, x: number, y: number) {
  const half = 22;
  const png = await page.screenshot({clip:{x:x - half, y:y - half, width:2 * half, height:2 * half}, scale:"css"});
  return page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D context missing");
    context.drawImage(bitmap, 0, 0);
    const {data, width} = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const value = (i: number) => (data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0);
    const dark = value(4 * (width * 2 + 2));
    let total = 0, peak = 0;
    for (let i = 0; i < data.length; i += 4) {
      total += Math.max(0, value(i) - dark);
      peak = Math.max(peak, value(i) - dark);
    }
    return {total, peak};
  }, Array.from(png));
}

test("a place with more reports shines larger and brighter", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.route("**/data/now.json", route =>
    route.continue({url:new URL("light-ladder/now.json", route.request().url()).href}));
  const lights = [];
  // One, ten, a hundred and a thousand reports (fixtures/dense-window/generate.py).
  for (const longitude of [-27, -19, -11, -3]) {
    await page.goto(`/?ll=-22,${longitude}&r=1500`);
    await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
    await expect(page.locator("[data-lens-readout]")).toContainText("report");
    const ring = await page.locator("[data-lens-ring]").boundingBox();
    if (!ring) throw new Error("the map has no Lens ring");
    const x = ring.x + ring.width / 2, y = ring.y + ring.height / 2;
    await expect.poll(async () => (await lightAt(page, x, y)).peak, {timeout:10_000}).toBeGreaterThan(60);
    lights.push(await lightAt(page, x, y));
  }
  for (let i = 1; i < lights.length; i++) {
    expect(lights[i]?.total).toBeGreaterThan((lights[i - 1]?.total ?? 0) * 1.3);
    expect(lights[i]?.peak).toBeGreaterThanOrEqual(lights[i - 1]?.peak ?? 0);
  }
});

test("the map key explains the light", async ({page}) => {
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
  await page.getByText("Map key", {exact:true}).click();
  await expect(page.getByText("more reports, brighter light", {exact:false})).toBeVisible();
});
