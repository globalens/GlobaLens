// New data, and the map becoming ready, leave the list someone is reading where it is.
import {expect,test,type Page} from "@playwright/test";

const list = (page:Page) => page.getByRole("region",{name:"Headlines in the Lens"});
const rows = (page:Page) => list(page).locator("li:has(> a)");
const offer = (page:Page) => list(page).getByRole("button",{name:/new reports here/});

async function serveMovingList(page:Page) {
  let next = false;
  await page.route("**/data/now.json",route =>
    route.continue({url:new URL(`moving-list/${next ? "next" : "first"}.json`,route.request().url()).href}));
  return async () => {
    next = true;
    const pointer = page.waitForResponse(res => res.url().endsWith("next.json") || res.url().endsWith("/data/now.json"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await pointer;
  };
}
const top = (page:Page, name:string) => list(page).getByRole("link",{name,exact:true}).evaluate(el => el.getBoundingClientRect().top);

test("an update in the middle of the list keeps the reader's place and offers the new reports", async ({page,isMobile}) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  const update = await serveMovingList(page);
  await page.goto("/?ll=20,30" + (isMobile ? "&drawer=full" : ""));
  await expect(rows(page)).toHaveCount(50);
  const reading = rows(page).nth(39).getByRole("link").first();
  const title = await reading.innerText();
  await reading.evaluate(el => el.scrollIntoView({block:"center"}));
  const before = await top(page,title);

  await update();
  await expect(offer(page)).toHaveText(/^3 new reports here\. Show$/);
  expect(await top(page,title)).toBeCloseTo(before,0);
  await expect(rows(page)).toHaveCount(50);
  await expect(list(page).getByRole("link",{name:/late dispatch/})).toHaveCount(0);

  // The offer is in view, and taking it goes to the new headlines at the top.
  await expect(offer(page)).toBeInViewport();
  await offer(page).click();
  await expect(rows(page).first()).toContainText("Synthetic late dispatch");
  await expect(rows(page).first()).toBeInViewport();
  await expect(offer(page)).toHaveCount(0);
  await expect(list(page)).toBeFocused();
});

test("an update shows at once to a reader at the top of the list", async ({page}) => {
  const update = await serveMovingList(page);
  await page.goto("/?ll=20,30");
  await expect(rows(page).first()).toBeVisible();
  await update();
  await expect(rows(page).first()).toContainText("Synthetic late dispatch");
  await expect(offer(page)).toHaveCount(0);
});

test("going back to the top of the list brings the new reports in", async ({page,isMobile}) => {
  const update = await serveMovingList(page);
  await page.goto("/?ll=20,30" + (isMobile ? "&drawer=full" : ""));
  await expect(rows(page)).toHaveCount(50);
  await rows(page).nth(30).evaluate(el => el.scrollIntoView({block:"center"}));
  await update();
  await expect(offer(page)).toBeVisible();
  await rows(page).first().evaluate(el => {
    for (let box = el.parentElement; box; box = box.parentElement) if (box.scrollTop) box.scrollTop = 0;
  });
  await expect(rows(page).first()).toContainText("Synthetic late dispatch");
  await expect(offer(page)).toHaveCount(0);
});

test("a keyboard reader keeps the focused headline through an update", async ({page}) => {
  const update = await serveMovingList(page);
  await page.goto("/?ll=20,30");
  const second = rows(page).nth(1).getByRole("link").first();
  await second.focus();
  const title = await second.innerText();
  await update();
  await expect(offer(page)).toBeVisible();
  await expect(list(page).getByRole("link",{name:title,exact:true})).toBeFocused();
});

test("rows keep their height when the map becomes ready", async ({page}) => {
  await page.addInitScript(() => {
    const heights = new Set<number>(), pending = {seen:false};
    Object.assign(window,{__heights:heights,__pending:pending});
    const sample = () => {
      const rows = document.querySelectorAll('section[data-language] li:has(> a)');
      if (rows[1]) heights.add(Math.round(rows[1].getBoundingClientRect().height));
      if (document.querySelector("button[data-pending]")) pending.seen = true;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await serveMovingList(page);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/basemap/**",async route => { await hold; await route.continue(); });
  try {
    await page.goto("/?ll=20,30");
    await expect(rows(page).nth(1)).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
  } finally { release(); }
  await expect(list(page).getByRole("button",{name:/Show on map/}).first()).toBeAttached();
  const seen = await page.evaluate(() => {
    const {__heights,__pending} = window as unknown as {__heights:Set<number>; __pending:{seen:boolean}};
    return {heights:[...__heights], pending:__pending.seen};
  });
  expect(seen.pending).toBe(true);
  expect(seen.heights).toHaveLength(1);
});

test("headlines stay where they are when the map names the place", async ({page,isMobile}) => {
  test.skip(!isMobile,"a wide page shows the place beside the headlines");
  // A provisional name takes one line and the map's own name two. The list moved down between a reader's
  // aim and the tap, which then landed on the row above.
  await page.addInitScript(() => {
    const seen = {tops:new Set<number>(), names:new Set<string>()};
    Object.assign(window,{__seen:seen});
    const sample = () => {
      const row = document.querySelector("section[data-language] li > a");
      if (row) {
        seen.tops.add(Math.round(row.getBoundingClientRect().top));
        seen.names.add(document.querySelector("#reader-headlines h2")?.textContent ?? "");
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/basemap/**",async route => { await hold; await route.continue(); });
  const place = page.getByRole("complementary",{name:"In the Lens"}).getByRole("heading",{level:2});
  try {
    await page.goto("/?ll=20,30");
    await expect(rows(page).first()).toBeAttached();
    await expect(place).toHaveText("Sudan");
    await page.evaluate(() => document.fonts.ready);
  } finally { release(); }
  await expect(place).toHaveText("Fixture region, Fixture country");
  await expect(list(page).getByRole("button",{name:/Show on map/}).first()).toBeAttached();
  const seen = await page.evaluate(() => {
    const {tops,names} = (window as unknown as {__seen:{tops:Set<number>; names:Set<string>}}).__seen;
    return {tops:[...tops], names:[...names]};
  });
  expect(seen.names).toEqual(["Sudan","Fixture region, Fixture country"]);
  expect(seen.tops).toHaveLength(1);
});
