// Light means attention (ADR-0041): on the finished page, a more covered place is never dimmer.
import { expect, test, type Page } from "@playwright/test";

/** One of the windows written by fixtures/dense-window/generate.py. */
async function useWindow(page: Page, name: string) {
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.route("**/data/now.json", route =>
    route.continue({url:new URL(name + "/now.json", route.request().url()).href}));
}
/** Open a view and wait for its lights. Returns the middle of the Lens. */
async function showView(page: Page, view: string) {
  await page.goto(view);
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
  await expect(page.locator("[data-lens-readout]")).toContainText("report");
  const ring = await page.locator("[data-lens-ring]").boundingBox();
  if (!ring) throw new Error("the map has no Lens ring");
  return {x:ring.x + ring.width / 2, y:ring.y + ring.height / 2, radius:ring.width / 2};
}
/** Pixels of a part of the finished page. */
async function pixels(page: Page, clip: {x: number; y: number; width: number; height: number}) {
  const png = await page.screenshot({clip, scale:"css"});
  return page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D context missing");
    context.drawImage(bitmap, 0, 0);
    return {width:bitmap.width, height:bitmap.height, data:Array.from(context.getImageData(0, 0, bitmap.width, bitmap.height).data)};
  }, Array.from(png));
}
/** The light added around a point, over the darkness beside it. */
async function lightAt(page: Page, x: number, y: number) {
  const half = 22;
  const {width, data} = await pixels(page, {x:x - half, y:y - half, width:2 * half, height:2 * half});
  const value = (i: number) => (data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0);
  const dark = value(4 * (width * 2 + 2));
  let total = 0, peak = 0;
  for (let i = 0; i < data.length; i += 4) {
    total += Math.max(0, value(i) - dark);
    peak = Math.max(peak, value(i) - dark);
  }
  return {total, peak};
}
/** WCAG contrast of the brightest warm spot in a square against the ground around that spot. */
async function contrastNear(page: Page, x: number, y: number, half: number) {
  const {width, height, data} = await pixels(page, {x:x - half - 10, y:y - half - 10, width:2 * half + 20, height:2 * half + 20});
  const linear = (value: number) => value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4;
  const at = (px: number, py: number) => { const i = 4 * (py * width + px); return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0] as const; };
  const luminance = (px: number, py: number) => { const [r, g, b] = at(px, py); return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b); };
  let spot = {x:10, y:10, light:0};
  for (let py = 10; py < height - 10; py++) for (let px = 10; px < width - 10; px++) {
    const [r, , b] = at(px, py), light = luminance(px, py);
    if (r > b + 15 && light > spot.light) spot = {x:px, y:py, light};
  }
  const around: number[] = [];
  for (let dy = -9; dy <= 9; dy++) for (let dx = -9; dx <= 9; dx++)
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 5) around.push(luminance(spot.x + dx, spot.y + dy));
  around.sort((a, b) => a - b);
  return (spot.light + 0.05) / ((around[around.length >> 1] ?? 0) + 0.05);
}
/** The warmest 24-pixel square of an area. Labels and the ring are not warm, so they do not count. */
async function warmest(page: Page, clip: {x: number; y: number; width: number; height: number}) {
  const {width, height, data} = await pixels(page, clip), side = 24;
  let most = 0;
  for (let top = 0; top + side <= height; top += 6) for (let left = 0; left + side <= width; left += 6) {
    let warm = 0;
    for (let y = top; y < top + side; y++) for (let x = left; x < left + side; x++) {
      const i = 4 * (y * width + x);
      warm += Math.max(0, (data[i] ?? 0) - (data[i + 2] ?? 0));
    }
    most = Math.max(most, warm / side ** 2);
  }
  return most;
}

test("a crowd elsewhere never hides a lonely place with one report", async ({page}) => {
  // The village in the middle of the Lens, from the opening distance.
  await useWindow(page, "lonely-village");
  const middle = await showView(page, "/?ll=-22,-19&r=3000");
  await expect.poll(() => contrastNear(page, middle.x, middle.y, 6), {timeout:10_000}).toBeGreaterThan(3);
  // Straight above the ring, 30 degrees from its centre.
  const south = await showView(page, "/?ll=-52,-19&r=3000");
  await expect.poll(() => contrastNear(page, south.x, south.y - south.radius * 1.09, 12), {timeout:10_000}).toBeGreaterThan(3);
});

test("a crowd at the edge of the globe never outshines the same crowd in the middle", async ({page}, info) => {
  test.skip(info.project.name === "phone", "The edge is beyond the sides of a phone screen");
  await useWindow(page, "lonely-village");
  const {x, y} = await showView(page, "/?ll=20,30");
  const middle = () => warmest(page, {x:x - 70, y:y - 70, width:140, height:140});
  // Only that the crowd has lit: how warm it gets differs between a graphics card and CI's software one.
  await expect.poll(middle, {timeout:10_000}).toBeGreaterThan(10);
  const inside = await middle();
  // The same crowd, 62 degrees to the west of the middle.
  const turned = await showView(page, "/?ll=20,92");
  const edge = () => warmest(page, {x:turned.x - 375, y:turned.y - 200, width:135, height:260});
  await expect.poll(edge, {timeout:10_000}).toBeGreaterThan(5);
  expect(await edge()).toBeLessThan(inside);
});

test("a place with more reports shines larger and brighter", async ({page}) => {
  await useWindow(page, "light-ladder");
  const lights = [];
  // One, ten, a hundred and a thousand reports (fixtures/dense-window/generate.py).
  for (const longitude of [-27, -19, -11, -3]) {
    const {x, y} = await showView(page, `/?ll=-22,${longitude}&r=1500`);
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
