// The pin stands on its light, and the place's name is written once, right under it.
import { expect, test, type Page } from "@playwright/test";

const LIGHT = {longitude:-0.1167, latitude:51.5};
/** Invented districts around the real city, and the city itself where the closer map writes it. */
const PLACES = [
  {name:"London", longitude:-0.1167 - 0.075, latitude:51.5 + 0.004},
  {name:"Pin Hill", longitude:-0.1167, latitude:51.5 + 0.012},
  {name:"Far Hamlet", longitude:-0.1167 - 0.03, latitude:51.5 - 0.028},
];

/** One tile of the closer map with the names in it (the Mapbox Vector Tile format, version 2). */
function tile(z: number, x: number, y: number) {
  const varint = (n: number): number[] => n < 128 ? [n] : [n % 128 + 128, ...varint(Math.floor(n / 128))];
  const bytes = (field: number, data: number[]) => [...varint(field * 8 + 2), ...varint(data.length), ...data];
  const text = (field: number, value: string) => bytes(field, [...Buffer.from(value)]);
  const inside = PLACES.flatMap(({name, longitude, latitude}) => {
    const north = Math.asinh(Math.tan(latitude * Math.PI / 180));
    const at = [(longitude + 180) / 360, (1 - north / Math.PI) / 2].map((world, i) => Math.floor((world * 2 ** z - (i ? y : x)) * 4096));
    return at.every(value => value >= 0 && value < 4096) ? [{name, at}] : [];
  });
  const features = inside.flatMap(({at}, i) => bytes(2, [...bytes(2, [0, i]), 24, 1, ...bytes(4, [9, ...at.flatMap(value => varint(value * 2))])]));
  return Buffer.from(bytes(3, [...text(1, "place"), ...features, ...text(3, "name"),
    ...inside.flatMap(({name}) => bytes(4, text(1, name))), ...varint(40), ...varint(4096), ...varint(120), 2]));
}

/** How many pixels of a name (nearly white, unlike a light) a part of the page holds, measured from the light. */
async function ink(page: Page, light: {x: number; y: number}, [left, top, right, bottom]: [number, number, number, number]) {
  const png = await page.screenshot({clip:{x:light.x + left, y:light.y + top, width:right - left, height:bottom - top}, scale:"css"});
  return page.evaluate(async source => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(source)]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    if (!context) throw new Error("2D context missing");
    context.drawImage(bitmap, 0, 0);
    const {data} = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.min(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0) > 170) count++;
    return count;
  }, Array.from(png));
}

async function open(page: Page, zoom: string, feed = "one-city", {longitude, latitude} = LIGHT) {
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.route("**/data/now.json", route => route.continue({url:new URL(feed + "/now.json", route.request().url()).href}));
  await page.route("https://tiles.openfreemap.org/**", route => {
    const [z, x, y] = (/\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(route.request().url()) ?? []).slice(1).map(Number);
    return z === undefined || x === undefined || y === undefined
      ? route.fulfill({json:{tilejson:"3.0.0", tiles:["https://tiles.openfreemap.org/{z}/{x}/{y}.pbf"]}})
      : route.fulfill({contentType:"application/vnd.mapbox-vector-tile", body:tile(z, x, y)});
  });
  await page.goto(`/?ll=${latitude},${longitude}${zoom}`);
  await expect(page.locator("[data-lens-readout]")).toContainText("40 reports", {timeout:20_000});
  const ring = await page.locator("[data-lens-ring]").boundingBox();
  if (!ring) throw new Error("the map has no Lens ring");
  return {x:Math.round(ring.x + ring.width / 2), y:Math.round(ring.y + ring.height / 2)};
}

/** Everything the pin covers, and a little beside it: no name may reach in here. */
async function expectClear(page: Page, light: {x: number; y: number}) {
  const marker = page.locator(".maplibregl-marker");
  await expect(marker).toBeVisible();
  // The pin's lowest corner is on the light.
  expect(await marker.evaluate(el => {
    const box = el.getBoundingClientRect(), pin = getComputedStyle(el, "::before");
    return Math.round(box.y + box.height / 2 + Number.parseFloat(pin.translate.split(" ")[1] ?? "") + box.width / Math.SQRT2);
  }) - light.y).toBeGreaterThanOrEqual(-2);
  // The name is under the light.
  await expect.poll(() => ink(page, light, [-34, 10, 34, 30]), {timeout:10_000}).toBeGreaterThan(40);
  for (const side of [[-45, -30, -15, -2], [15, -30, 45, -2]] as const) {
    await expect.poll(() => ink(page, light, [...side])).toBe(0);
  }
}

test("on the opening globe the pin stands on its light, and the name moves from above it to below it", async ({page}) => {
  const light = await open(page, "");
  await expect.poll(() => ink(page, light, [-34, -30, 34, -6]), {timeout:10_000}).toBeGreaterThan(40);
  await page.mouse.click(light.x, light.y);
  await expectClear(page, light);
  await page.keyboard.press("Escape");
  await expect.poll(() => ink(page, light, [-34, -30, 34, -6]), {timeout:10_000}).toBeGreaterThan(40);
});

test("close up the city's own label and a name behind the pin give way, and other names stay", async ({page}) => {
  const light = await open(page, "&z=10");
  const [city, hamlet]: [number, number, number, number][] = [[-150, -20, -70, 10], [-85, 45, 0, 85]];
  if (!city || !hamlet) throw new Error("Missing areas");
  await expect.poll(() => ink(page, light, city), {timeout:15_000}).toBeGreaterThan(40);
  await expect.poll(() => ink(page, light, hamlet)).toBeGreaterThan(40);
  await page.mouse.click(light.x, light.y);
  await expectClear(page, light);
  await expect.poll(() => ink(page, light, city)).toBe(0);
  expect(await ink(page, light, hamlet)).toBeGreaterThan(40);
});

test("a pin beside the city leaves the city its name, next to the pin", async ({page}) => {
  // London is 18 km south of the light, about 12 pixels below it at this zoom.
  const light = await open(page, "&z=5", "beside-city", {longitude:-0.1167, latitude:51.66});
  await page.mouse.click(light.x, light.y);
  await expect(page.locator(".maplibregl-marker")).toBeVisible();
  await expect.poll(() => ink(page, light, [16, 2, 70, 24]), {timeout:15_000}).toBeGreaterThan(40);
  // Written under the light it would read as the pin's own name.
  await expect.poll(() => ink(page, light, [-34, 10, 8, 30])).toBe(0);
});
