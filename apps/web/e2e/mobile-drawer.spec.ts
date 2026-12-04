import { expect, test, type Locator } from "@playwright/test";

// Visibility alone accepts elements under a fixed header or outside a clipped viewport.
async function reachable(control: Locator) {
  return control.evaluate(el => {
    const rect = el.getClientRects()[0];
    if (!rect || rect.left < 0 || rect.right > document.documentElement.clientWidth ||
        rect.top < 0 || rect.bottom > window.innerHeight) return false;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return el.contains(hit);
  });
}

for (const [width, height] of [[390, 844], [320, 568]] as const) {
  test(`the full reader keeps filters, credits and keyboard controls usable at ${width}px`, async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "the drawer uses the phone layout");
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    // Exercise both attribution sets without contacting a tile provider.
    const tileHost = "https://tiles.openfreemap.org";
    await page.route(tileHost + "/**", route => new URL(route.request().url()).pathname === "/planet"
      ? route.fulfill({json: {tilejson: "3.0.0", tiles: [tileHost + "/{z}/{x}/{y}.pbf"]}})
      : route.fulfill({contentType: "application/vnd.mapbox-vector-tile", body: Buffer.alloc(0)}));
    const highZoom = width === 320;
    await page.goto("/?ll=20,30&lang=ar&z=" + (highZoom ? 8 : 2));
    const map = page.getByRole("region", { name: "Interactive globe" });
    const key = page.locator("summary").filter({ hasText: "Map key" });
    const clock = page.locator("#data-clock-summary");
    const expand = page.getByRole("button", { name: "Show more of the list" });
    const collapse = page.getByRole("button", { name: "Show less of the list" });
    const panel = page.getByRole("complementary", { name: "In the Lens" });
    await expect(map).toBeVisible();
    const position = await page.getByLabel("Lens centre").textContent();
    const selected = page.getByRole("combobox", { name: "Source language" });
    await expect(selected).toHaveValue("ar");
    const box = await clock.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    await expand.press("Enter");
    await expect(page.locator('[data-detent="half"]')).toHaveCount(1);
    await expand.press("Space");
    await expect(collapse).toBeFocused();
    await expect.poll(() => reachable(collapse)).toBe(true);
    await expect(map).toBeHidden();
    await expect(key).toBeHidden();
    await expect.poll(() => page.locator("canvas.maplibregl-canvas").evaluate(canvas => {
      const ring = document.querySelector("[data-lens-ring]");
      return ring !== null && canvas.clientHeight + 1 >= ring.getBoundingClientRect().height;
    })).toBe(true);
    await page.locator("canvas[tabindex]").evaluate(el => el.focus());
    await expect(collapse).toBeFocused();
    await expect(page.getByRole("combobox", { name: "Source language" })).toHaveCount(1);
    await expect(selected).toHaveValue("ar");
    const all = selected;
    await all.selectOption("");
    const article = page.getByRole("link", { name: "Synthetic city dispatch" });
    await expect(article).toBeVisible();
    await expect.poll(() => reachable(article)).toBe(true);
    const mapCredits = highZoom ? ["OpenFreeMap", "© OpenMapTiles"] : ["Protomaps"];
    for (const name of ["GDELT", "Natural Earth", ...mapCredits, "© OpenStreetMap contributors", "Sources"]) {
      const link = page.getByRole("link", { name, exact: true });
      await expect.poll(() => reachable(link), {message: name}).toBe(true);
    }
    const picker = page.getByRole("combobox", { name: "Source language" });
    await picker.focus();
    await expect.poll(() => reachable(picker)).toBe(true);
    await picker.selectOption("uk");
    await expect(picker).toHaveValue("uk");
    // Follow a full tab cycle, including the browser chrome between the last and first controls.
    await collapse.focus();
    let reachedCredits = false;
    for (let step = 0; step < 45; step++) {
      await page.keyboard.press("Tab");
      const focus = page.locator(":focus");
      if (!await focus.count()) continue;
      if (await collapse.evaluate(el => el === document.activeElement)) break;
      if (await focus.evaluate(el => el.matches('a[href="/attributions"]'))) reachedCredits = true;
      await expect.poll(() => reachable(focus)).toBe(true);
    }
    expect(reachedCredits).toBe(true);
    await expect(collapse).toBeFocused();
    await collapse.press("Enter");
    await expect(expand).toBeFocused();
    await expect(panel).toBeVisible();
    await expect(map).toBeVisible();
    await expect(key).toBeVisible();
    await expect(page.getByLabel("Lens centre")).toHaveText(position ?? "");
    await expect(picker).toHaveValue("uk");
    await all.selectOption("");
    await expect.poll(() => reachable(article)).toBe(true);
  });
}
