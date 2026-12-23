import { readFile } from "node:fs/promises";
import {visibleMap, openAbout } from "./support";
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";

const root = new URL("./fixtures/lens-feed/", import.meta.url);

test("settling shows linked city titles and leaves country titles behind their group", async ({page, context, isMobile}) => {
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
  const list = page.getByRole("region",{name:"Headlines from this area"});
  const title = list.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(title).toHaveCount(1);
  await expect(title).toHaveAttribute("lang","en");
  await expect(title).toHaveAttribute("dir","ltr");
  const copies = list.getByRole("button",{name:"2 outlets",exact:true});
  await expect(copies).toBeVisible();
  const beforeOpen = [...reads];
  await context.setOffline(true);
  if (isMobile) {
    await copies.tap();
    await expect(page.getByRole("button", {name: "More news", exact: true})).toHaveAttribute("aria-expanded","true");
  } else {
    await title.focus();
    await page.keyboard.press("Tab");
    await expect(copies).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(list.getByRole("button", {name:/Show on map/}).first()).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
  }
  await expect.poll(() => copies.evaluate(el => {
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return [-15.5,15.5].every(offset => el.contains(document.elementFromPoint(x, y + offset)));
  })).toBe(true);
  const breakdown = list.getByRole("definition");
  await expect(breakdown).toHaveCount(2);
  await expect(breakdown.first()).toBeInViewport();
  await expect(breakdown.last()).toBeInViewport();
  for (const outlet of ["first.example","second.example"]) {
    await expect(list.getByRole("term").filter({hasText:outlet})).toBeVisible();
  }
  const originals = list.locator("dl").getByRole("link",{name:"Synthetic city dispatch",exact:true});
  await expect(originals).toHaveCount(2);
  for (const [index, href] of ["https://first.example/example/1","https://second.example/example/2"].entries()) {
    const original = originals.nth(index);
    await expect(original).toBeVisible();
    await expect(original).toHaveAttribute("href",href);
    await expect(original).toHaveAttribute("lang","en");
    await expect(original).toHaveAttribute("dir","ltr");
  }
  await expect(list.locator("dl").locator("time")).toHaveCount(2);
  const accessibility = await new AxeBuilder({page}).include("#reader-headlines ul").analyze();
  expect(accessibility.violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  if (isMobile) await copies.tap();
  else await page.keyboard.press("Space");
  await expect(breakdown).toHaveCount(0);
  await context.setOffline(false);
  expect(reads).toEqual(beforeOpen);
  expect(opened).toBe(false);
  await expect(title).toHaveCount(1);
  await expect(list.getByText("Synthetic country dispatch")).toHaveCount(0);
  const countScope = list.getByText(/Reports placed only in a country, state or region/);
  await expect(countScope).toContainText(/30 Nov 02:00, your time/);
  const readCount = reads.length;
  const sheet = await openAbout(page);
  await expect(sheet.getByText("1 more placed only in the country or region.")).toBeVisible();
  // Every report here has a place, so no sentence counts those without one.
  await expect(sheet.getByText(/have no clear place/)).toHaveCount(0);
  const range = (await countScope.innerText()).split(/region, /)[1] ?? "missing";
  await expect(sheet.getByText("Collected by GDELT " + range)).toBeVisible();
  expect(reads).toHaveLength(readCount);
  await page.keyboard.press("Escape");
  const before = reads.filter(p=>p.includes("/titles/")).length;
  await list.getByRole("button",{name:/Country.*Fixture country/}).click();
  await expect(list.getByRole("link",{name:"Synthetic country dispatch"})).toBeVisible();
  expect(reads.filter(p=>p.includes("/titles/")).length).toBe(before + 1);
  await title.click();
  await expect.poll(()=>opened).toBe(true);
});

test("a retained headline keeps its disclosure on settle and starts closed on a new page", async ({page}) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  // Anchor on the synthetic duplicate, so the subsequent move stays inside its aperture.
  await page.goto("/?ll=20,30");
  const summary = page.getByRole("region", {name:"Headlines from this area"}).getByRole("button",{name:"2 outlets",exact:true});
  await summary.click();
  const region = page.getByRole("region", {name:"Headlines from this area"});
  const details = region.locator("li button[aria-expanded=true]");
  const retained = await details.elementHandle();
  if (!retained) throw new Error("missing copy disclosure");
  const initial = new URL(page.url()).searchParams.get("ll");
  // Move a short distance within the aperture. A full arrow-key step can move
  // beyond the entire ring on a narrow phone.
  const centre = await visibleMap(page);
  await page.mouse.click(centre.x + 28, centre.y);
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).not.toBe(initial);
  await expect(region.locator("[aria-busy]").first()).toHaveAttribute("aria-busy", "false");
  await expect(region.getByRole("term")).toHaveCount(2);
  await expect(details).toHaveCount(1);
  expect(await retained.evaluate(element => element.isConnected)).toBe(true);
  await page.reload();
  await expect(summary).toHaveCount(1, {timeout:15_000});
  await expect(details).toHaveCount(0);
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
      await globe.press("Shift+ArrowRight");
      await expect.poll(sharedCenter).not.toBe(before);
      longitude = Number(sharedCenter()?.split(",")[1]);
    }
    expect(longitude).toBeGreaterThanOrEqual(75);
    await expect(original).toHaveCount(0);
    expect(await page.locator("html").getAttribute("data-headline-exit")).toBe(reduced ? null : "seen");
  });
}

test("the copy count stays inside its disclosure when phone text is doubled", async ({page,isMobile}) => {
  test.skip(!isMobile,"mobile user text scaling");
  await page.setViewportSize({width:320,height:568});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  const more = page.getByRole("button",{name: "More news", exact: true});
  await more.press("Enter");
  const copies = page.getByRole("region", {name:"Headlines from this area"}).getByRole("button",{name:"2 outlets",exact:true});
  await expect(copies).toBeAttached();
  const original = await copies.evaluate(el => getComputedStyle(el).fontSize);
  await page.evaluate(() => {
    const sheet = document.styleSheets[0];
    if (!sheet) throw new Error("Missing stylesheet");
    sheet.insertRule("* { -webkit-text-size-adjust: 200% !important; text-size-adjust: 200% !important }",sheet.cssRules.length);
  });
  await expect.poll(() => copies.evaluate(el=>Number.parseFloat(getComputedStyle(el).fontSize)))
    .toBeGreaterThan(Number.parseFloat(original)*1.95);
  await expect.poll(() => copies.evaluate(el=>{
    const bounds=el.getBoundingClientRect();
    const range=document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].every(r=>r.top >= bounds.top-1 && r.bottom <= bounds.bottom+1 &&
      r.left >= bounds.left-1 && r.right <= bounds.right+1);
  })).toBe(true);
});
