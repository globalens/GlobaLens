// Light means attention (ADR-0041): on the finished page, a more covered place is never dimmer.
import { expect, test, type Page } from "@playwright/test";
import { serveEmptyDetailTiles, warmPixelsAt, openAbout } from "./support";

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
/** How much redder than blue the warmest pixel is. The dark map and its labels are not warm. */
async function warmth(page: Page, x: number, y: number) {
  const {data} = await pixels(page, {x:x - 9, y:y - 9, width:18, height:18});
  let most = 0;
  for (let i = 0; i < data.length; i += 4) most = Math.max(most, (data[i] ?? 0) - (data[i + 2] ?? 0));
  return most;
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
  // With the list below the map, where the globe is as large as these limits were measured for.
  await page.setViewportSize({width:1024, height:900});
  const {x, y} = await showView(page, "/?ll=20,30");
  const middle = () => warmest(page, {x:x - 70, y:y - 70, width:140, height:140});
  // Only that the crowd has lit: how warm it gets differs between a graphics card and CI's software one.
  await expect.poll(middle, {timeout:10_000}).toBeGreaterThan(10);
  const inside = await middle();
  // The same crowd, 62 degrees to the west of the middle.
  const turned = await showView(page, "/?ll=20,92");
  const edge = () => warmest(page, {x:turned.x - 230, y:turned.y - 110, width:110, height:140});
  await expect.poll(edge, {timeout:10_000}).toBeGreaterThan(3);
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

test("the detail map lies under the lights, not over them", async ({page}) => {
  await useWindow(page, "light-ladder");
  await serveEmptyDetailTiles(page);
  const detail = page.waitForResponse(response => response.url().endsWith(".pbf"));
  const {x, y} = await showView(page, "/?ll=-22,-3&r=20");
  await detail;
  await page.waitForTimeout(1000); // The light is there at first, until the detail map is drawn.
  expect((await lightAt(page, x, y)).peak).toBeGreaterThan(60);
});

/** Degrees to the horizon from a view of 3,000 km on the equator, and where a place on the equator is drawn, in pixels from the middle. */
async function equator(page: Page, radius: number) {
  const height = await page.locator("[data-lens-ring]").evaluate(ring => (ring.closest("[data-webgl]") as HTMLElement).clientHeight);
  // The camera's focal length is one and a half times the height of the page (camera.ts).
  const focal = 1.5 * height, rim = 3000 / 6371;
  const globe = radius * focal / (focal * Math.sin(rim) - radius * (1 - Math.cos(rim)));
  return {
    horizon: Math.acos(globe / (globe + focal)) * 180 / Math.PI,
    at(degrees: number) {
      const angle = degrees * Math.PI / 180;
      return focal * globe * Math.sin(angle) / (focal + globe * (1 - Math.cos(angle)));
    },
  };
}
const centre = (page: Page) => page.getByLabel("Middle of the ring");
const cursor = (page: Page) => page.getByRole("region", {name:"Interactive globe"}).evaluate(canvas => (canvas as HTMLElement).style.cursor);

test("a place behind the globe cannot be seen, pointed at or clicked", async ({page}) => {
  await useWindow(page, "click-targets");
  // The place is at 140° W. This view is only to learn where this screen's horizon is.
  const {horizon} = await equator(page, (await showView(page, "/?ll=0,-90&r=3000")).radius);
  // Just inside the edge the light is there: it can be seen, pointed at and clicked.
  const front = await showView(page, `/?ll=0,${(-140 + horizon - 12).toFixed(2)}&r=3000`);
  const seen = {x:front.x - (await equator(page, front.radius)).at(horizon - 12), y:front.y};
  await expect.poll(() => warmth(page, seen.x, seen.y), {timeout:10_000}).toBeGreaterThan(20);
  await page.mouse.move(seen.x, seen.y);
  await expect.poll(() => cursor(page)).toBe("pointer");
  await page.mouse.click(seen.x, seen.y);
  await expect(centre(page)).toHaveText("0.00° N 140.00° W");
  // Three degrees past the edge, MapLibre still gives it a position on the globe's face.
  const behind = await showView(page, `/?ll=0,${(-140 + horizon + 3).toFixed(2)}&r=3000`);
  const hidden = {x:behind.x - (await equator(page, behind.radius)).at(horizon + 3), y:behind.y};
  await page.waitForTimeout(800); // Longer than the lights take to fade in.
  expect(await warmth(page, hidden.x, hidden.y)).toBeLessThan(8);
  await page.mouse.move(hidden.x + 1, hidden.y);
  await page.mouse.move(hidden.x, hidden.y);
  await page.waitForTimeout(400); // Pointing answers after 110 ms.
  expect(await cursor(page)).toBe("");
  const before = await centre(page).innerText();
  await page.mouse.click(hidden.x, hidden.y);
  // The click still counts: the globe turns to the ground that was under the pointer.
  await expect(centre(page)).not.toHaveText(before);
  await expect(centre(page)).not.toHaveText("0.00° N 140.00° W");
});

test("a click takes the nearest light, also when its neighbour is in reach", async ({page}) => {
  await useWindow(page, "click-targets");
  // The neighbours are less than ten pixels apart at this distance.
  for (const [longitude, other] of [["25.00", "24.20"], ["24.20", "25.00"]] as const) {
    const {x, y, radius} = await showView(page, `/?ll=0,-${other}&r=1000`);
    const step = (Number(other) - Number(longitude)) * 111.2 / 1000 * radius;
    await expect.poll(() => warmPixelsAt(page, x, y), {timeout:10_000}).toBeGreaterThan(0);
    await page.mouse.click(x + step, y);
    await expect(centre(page)).toHaveText(`0.00° N ${longitude}° W`);
  }
});

test("the flat map goes on across the date line, with its lights", async ({page}) => {
  await useWindow(page, "click-targets");
  await serveEmptyDetailTiles(page);
  // The place is 1.5 km to the west of this view, on the other side of the line.
  const {x, y, radius} = await showView(page, "/?ll=0,-179.995&r=1.2");
  const place = {x:x - 0.01374 * 111.2 / 1.2 * radius, y};
  await expect.poll(async () => (await lightAt(page, place.x, place.y)).peak, {timeout:10_000}).toBeGreaterThan(60);
  await page.mouse.click(place.x, place.y);
  await expect(centre(page)).toHaveText(/^0\.00° [NS] 179\.99° E$/);
});

test("the sheet about the map keeps its samples in forced colours", async ({page}) => {
  await page.emulateMedia({forcedColors:"active"});
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
  const key = await openAbout(page);
  const samples = await key.locator("p i").evaluateAll(all => all.map(sample => {
    const {backgroundColor, borderBottomWidth, borderBottomColor} = getComputedStyle(sample);
    const page = getComputedStyle(document.body).backgroundColor;
    return borderBottomWidth === "0px" ? backgroundColor !== page && backgroundColor !== "rgba(0, 0, 0, 0)" : borderBottomColor !== page;
  }));
  // Three lights and the wide area.
  expect(samples).toEqual([true, true, true, true]);
});

test("the sheet about the map explains the light", async ({page}) => {
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
  const key = await openAbout(page);
  await expect(key.getByText("The more reports, the brighter it is.", {exact:false})).toBeVisible();
});
