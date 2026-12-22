import { type Page, expect, test } from "@playwright/test";

// This point lies outside the synthetic world's land polygon. The local map
// renders ocean here; a healthy empty OpenMapTiles tile renders its land background.
async function mapColor(page: Page) {
  const map = await page.getByRole("region", {name: "Interactive globe"}).boundingBox();
  if (!map) throw new Error("map missing");
  const clip = {x: Math.floor(map.x + map.width * 0.76), y: Math.floor(map.y + map.height * 0.6), width: 1, height: 1};
  const png = await page.screenshot({clip, scale: "css"});
  return page.evaluate(async bytes => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], {type: "image/png"}));
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    if (!context) throw new Error("2D context missing");
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, Array.from(png));
}

const host = "https://tiles.openfreemap.org";

for (const outcome of ["missing family", "one hole", "sparse parent", "valid empty"] as const) {
  test(`high zoom with ${outcome} uses the matching map and credits`, async ({page}) => {
    let indexes = 0;
    const parents = new Set<string>();
    const requested = new Set<string>();
    await page.route(host + "/**", async route => {
      const {pathname} = new URL(route.request().url());
      if (pathname === "/planet") {
        indexes++;
        return route.fulfill({json: {
          tilejson: "3.0.0", sparse: outcome === "sparse parent", tiles: [host + "/fixture/{z}/{x}/{y}.pbf"],
        }});
      }
      requested.add(pathname);
      const zoom = Number(pathname.split("/")[2]);
      if (outcome === "sparse parent" && zoom <= 6) parents.add(pathname);
      if (outcome === "missing family" || (outcome === "one hole" && requested.size === 1) ||
          (outcome === "sparse parent" && zoom > 6)) {
        return route.fulfill({status: 404});
      }
      return route.fulfill({contentType: "application/vnd.mapbox-vector-tile", body: Buffer.alloc(0)});
    });
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.goto("/?ll=10,-110&z=6");
    const map = page.getByRole("region", {name: "Interactive globe"});
    await expect(map).toBeVisible();
    await expect(page.getByRole("link", {name: "Protomaps"})).toBeVisible();
    expect(indexes).toBe(0);
    await expect.poll(() => mapColor(page)).toEqual([3, 9, 16]);
    for (let i = 0; i < 24; i++) await map.press("[");
    await expect(page.getByLabel("Reach of the ring")).toHaveText("within 1 km");
    await expect.poll(() => requested.size).toBeGreaterThanOrEqual(3);
    if (outcome === "sparse parent") await expect.poll(() => parents.size).toBeGreaterThan(0);
    const fallback = outcome === "missing family";
    await expect(page.getByRole("link", {name: fallback ? "Protomaps" : "OpenFreeMap", exact: true})).toBeVisible();
    await expect.poll(() => mapColor(page)).toEqual(fallback ? [3, 9, 16] : [17, 24, 31]);
    await expect(page.getByText("Showing the low-detail map.", {exact: true})).toHaveCount(fallback ? 1 : 0);
  });
}
