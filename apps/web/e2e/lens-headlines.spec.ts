import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

const root = new URL("./fixtures/lens-feed/", import.meta.url);

test("settling shows linked city titles and leaves country titles behind their group", async ({page, context}) => {
  await page.route("**/data/now.json", route => route.fulfill({path: new URL("now.json", root).pathname}));
  const reads: string[] = [];
  await page.route("**/data/live/**", async route => {
    const key = new URL(route.request().url()).pathname.split("/data/")[1];
    if (!key || !/^live\/dt=[\d-]+\/(manifest|shards|titles)\/[a-f0-9]{32}\.(json|arrow)$/.test(key)) {
      return route.abort();
    }
    reads.push(key);
    await route.fulfill({body:await readFile(new URL(key, root)),contentType:key.endsWith(".json")?"application/json":"application/octet-stream"});
  });
  // No source site receives a request. Check a real click by intercepting the new page's navigation.
  let opened = false;
  await context.route("https://*.example/example/*", route => {
    opened = true;
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByRole("region", {name: "Interactive globe"})).toBeVisible({timeout: 15_000});
  const list = page.getByRole("region",{name:"Headlines in the Lens"});
  const title = list.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(title).toHaveCount(1);
  await expect(title).toHaveAttribute("lang","en");
  await expect(title).toHaveAttribute("dir","ltr");
  await expect(list.getByText("+1 copy · 2 outlets")).toBeVisible();
  await expect(list.getByText("Synthetic country dispatch")).toHaveCount(0);
  const before = reads.filter(p=>p.includes("/titles/")).length;
  await list.getByRole("button",{name:/Country-level coverage.*XX/}).click();
  await expect(list.getByRole("link",{name:"Synthetic country dispatch"})).toBeVisible();
  expect(reads.filter(p=>p.includes("/titles/")).length).toBe(before + 1);
  await title.click();
  await expect.poll(()=>opened).toBe(true);
});

for (const reduced of [false, true]) {
  test(`a settled city row leaves with ${reduced ? "an immediate cut" : "a fade"}`, async ({page}) => {
    await page.emulateMedia({reducedMotion:reduced ? "reduce" : "no-preference"});
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(frames, options) {
        if (this.tagName === "LI" && Array.isArray(frames) && frames[0]?.opacity === 1 && frames[1]?.opacity === 0) {
          document.documentElement.dataset["headlineExit"] = "seen";
        }
        return animate.call(this, frames, options);
      };
    });
    await page.goto("/");
    const globe = page.getByRole("region",{name:"Interactive globe"});
    await expect(globe).toBeVisible({timeout:15_000});
    const original = page.getByRole("link", {name:"Synthetic city dispatch"});
    await expect(original).toHaveCount(1);
    await globe.focus();
    // The HUD moves every frame. The share URL changes only after the pan settles.
    // Complete each pan until the 3,000 km cap is clear of the fixture at 30° E, 20° N.
    const sharedCenter = () => new URL(page.url()).searchParams.get("ll");
    let longitude = 30;
    for (let n = 0; n < 7 && longitude < 75; n++) {
      const before = sharedCenter();
      await globe.press("ArrowRight");
      await expect.poll(sharedCenter).not.toBe(before);
      longitude = Number(sharedCenter()?.split(",")[1]);
    }
    expect(longitude).toBeGreaterThanOrEqual(75);
    await expect(original).toHaveCount(0);
    expect(await page.locator("html").getAttribute("data-headline-exit")).toBe(reduced ? null : "seen");
  });
}
