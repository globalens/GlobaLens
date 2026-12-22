import {expect, test, type Locator} from "@playwright/test";

async function firstWordWidth(title: Locator) {
  return title.evaluate(el => {
    const range = document.createRange();
    const text = el.firstChild;
    if (!text) throw new Error("Missing title");
    range.setStart(text, 0);
    range.setEnd(text, "Synthetic".length);
    return range.getBoundingClientRect().width;
  });
}

async function reachable(target: Locator) {
  return target.evaluate(el => {
    const r = el.getBoundingClientRect();
    const panel = el.closest("aside");
    if (!panel) return false;
    const top = panel.getBoundingClientRect().top + panel.clientTop;
    return r.top >= top && r.bottom <= top + panel.clientHeight &&
      el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
}

// Put the next keyboard target partly inside the real scrollport. Firefox can leave
// it there on Tab or Shift+Tab even after the native scroll has fully settled.
async function leavePartVisible(target: Locator, edge: "top" | "bottom", pixels: number) {
  return target.evaluate((el, {edge, pixels}) => {
    const panel = el.closest("aside[data-scroll-reader]");
    if (!(panel instanceof HTMLElement)) throw new Error("Expected the scrolling reader");
    const top = panel.getBoundingClientRect().top + panel.clientTop;
    const bottom = top + panel.clientHeight;
    const r = el.getBoundingClientRect();
    panel.scrollTop += edge === "bottom" ? r.top - (bottom - pixels) : r.bottom - (top + pixels);
    const moved = el.getBoundingClientRect();
    return Math.min(bottom, moved.bottom) - Math.max(top, moved.top);
  }, {edge, pixels});
}

test("source and attribution links expose the 32px reader target", async ({page, isMobile}) => {
  test.skip(!isMobile, "the expanded drawer carries the credits");
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/?ll=20,30&z=2");
  const more = page.getByRole("button", {name: "More news", exact: true});
  await expect(page.getByRole("link", {name:"Synthetic city dispatch"})).toBeAttached({timeout:15_000});
  await more.press("Enter");
  await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent","half");
  await more.press("Space");
  const title = page.getByRole("link", {name:"Synthetic city dispatch"});
  const credit = page.getByRole("link", {name:"GDELT",exact:true});
  for (const target of [title, credit]) {
    await expect.poll(() => target.evaluate(el => {
      const r=el.getBoundingClientRect(), x=r.x+r.width/2, center=Math.round(r.y+r.height/2);
      let contiguous=0;
      for (let y=center-20; y<=center+20; y++) {
        contiguous=el.contains(document.elementFromPoint(x,y)) ? contiguous+1 : 0;
        if (contiguous>=32) return true;
      }
      return false;
    })).toBe(true);
  }
});

for (const height of [480, 568]) {
  test(`native mobile text scaling keeps both clocks, source links and credits reachable at 320×${height}`, async ({page, isMobile}) => {
    test.skip(!isMobile, "text-size-adjust is a mobile browser control");
    await page.setViewportSize({width:320, height});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    await page.goto("/?ll=20,30&z=2");
    const title = page.getByRole("link", {name:"Synthetic city dispatch"});
    await expect(title).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    const original = await firstWordWidth(title);
    // Chromium mobile's user text scaling preserves CSS viewport and layout dimensions.
    // Measure an actual glyph run so a disabled or ineffective override cannot pass.
    await page.evaluate(() => {
      const sheet = document.styleSheets[0];
      if (!sheet) throw new Error("Missing page stylesheet");
      sheet.insertRule("* { -webkit-text-size-adjust: 200% !important; text-size-adjust: 200% !important }", sheet.cssRules.length);
    });
    await expect.poll(() => firstWordWidth(title)).toBeGreaterThan(original * 1.95);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
    const clock = page.locator("#data-clock-summary");
    await expect.poll(() => clock.evaluate(el => {
      const r = el.getBoundingClientRect(), bar = el.closest("header")?.getBoundingClientRect();
      return !!bar && r.top >= 0 && r.left >= 0 && r.bottom <= bar.bottom && r.right <= innerWidth;
    })).toBe(true);
    const before = await title.getAttribute("href");
    const coordinates = await page.getByLabel("Middle of the ring").textContent();
    if (!coordinates || !before) throw new Error("Missing source link or middle of the ring");
    const more = page.getByRole("button", {name: "More news", exact: true});
    await more.press("Enter");
    await more.press("Space");
    const less = page.getByRole("button", {name: "More map", exact: true});
    await expect(less).toBeFocused();
    const sources = page.getByRole("link", {name:"Sources",exact:true});
    for (const stop of [title, sources]) {
      for (let i = 0; i < 35 && !(await stop.evaluate(el => document.activeElement === el)); i++) await page.keyboard.press("Tab");
      await expect(stop).toBeFocused();
      await expect.poll(() => reachable(stop)).toBe(true);
    }
    if (height === 568) {
      await page.getByRole("link", {name:"GDELT",exact:true}).evaluate(el => {
        const links = [...el.ownerDocument.querySelectorAll<HTMLElement>("#reader-headlines a, #reader-headlines button")].filter(link => link.getClientRects().length);
        const at = links.findIndex(link => link.getAttribute("href") === "/attributions");
        links[at - 1]?.focus();
      });
      expect(await leavePartVisible(sources, "bottom", 8)).toBeCloseTo(8, 0);
      await page.keyboard.press("Tab");
      await expect(sources).toBeFocused();
      await expect.poll(() => reachable(sources)).toBe(true);
      await less.focus();
      await page.keyboard.press("Tab");
      expect(await leavePartVisible(less, "top", 20)).toBeCloseTo(20, 0);
      await page.keyboard.press("Shift+Tab");
      await expect(less).toBeFocused();
      await expect.poll(() => reachable(less)).toBe(true);
      await sources.focus();
    }
    // Repeat in reverse so previously scrolled-off content must return into view.
    for (let i = 0; i < 35 && !(await title.evaluate(el => document.activeElement === el)); i++) await page.keyboard.press("Shift+Tab");
    await expect(title).toBeFocused();
    await expect.poll(() => reachable(title)).toBe(true);
    await expect(title).toHaveAttribute("href", before);
    await expect.poll(() => title.locator("..").evaluate(row =>
      [...row.querySelectorAll("bdi")].every(el => {
        const r=el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth;
      })
    )).toBe(true);
    await less.press("Enter");
    await expect(more).toBeFocused();
    await expect(page.getByLabel("Middle of the ring")).toHaveText(coordinates);
  });
}
