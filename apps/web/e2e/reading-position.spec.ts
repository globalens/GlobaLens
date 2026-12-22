// New data, and the map becoming ready, leave the list someone is reading where it is.
import {expect,test,type Page} from "@playwright/test";
import { openList } from "./support";

const list = (page:Page) => page.getByRole("region",{name:"Headlines from this area"});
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
  await page.route(/\/data\/(?:basemap|geo)\//,async route => { await hold; await route.continue(); });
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
  await page.route(/\/data\/(?:basemap|geo)\//,async route => { await hold; await route.continue(); });
  const place = page.getByRole("complementary",{name:"News from this area"}).getByRole("heading",{level:2});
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

for (const move of ["the globe","the language"] as const) {
  test(`a list held back for its reader is let go when they move ${move}`, async ({page,isMobile}) => {
    test.skip(isMobile && move === "the globe","a full drawer covers the globe on a phone");
    const update = await serveMovingList(page);
    await page.goto("/?ll=20,30" + (isMobile ? "&drawer=full" : ""));
    await expect(rows(page)).toHaveCount(50);
    await rows(page).nth(30).evaluate(el => el.scrollIntoView({block:"center"}));
    await update();
    await expect(offer(page)).toBeVisible();
    await expect(list(page).getByRole("link",{name:/late dispatch/})).toHaveCount(0);
    if (move === "the globe") {
      const globe = page.getByRole("region",{name:"Interactive globe"});
      await globe.focus();
      await globe.press("ArrowRight");
    } else await page.getByRole("combobox",{name:"Source language"}).selectOption("en");
    await expect(list(page).getByRole("link",{name:/late dispatch/}).first()).toBeAttached();
    await expect(offer(page)).toHaveCount(0);
  });
}

async function readTo26(page:Page, isMobile:boolean) {
  await page.emulateMedia({reducedMotion:"reduce"});
  await serveMovingList(page);
  await page.goto("/?ll=20,30");
  await expect(rows(page)).toHaveCount(50);
  if (isMobile) await openList(page);
  const row = rows(page).nth(25);
  const title = await row.getByRole("link").first().innerText();
  await expect(async () => {
    await row.evaluate(el => el.scrollIntoView({block:"center"}));
    await expect(row).toBeInViewport({timeout:500});
  }).toPass();
  // Wait until the place is in the history entry, which is a moment after the last scroll.
  await expect.poll(() => page.evaluate(() => (history.state as {glListPlace?:{top:number}} | null)?.glListPlace)).toBeTruthy();
  await page.waitForTimeout(400);
  return {title, before:await top(page,title)};
}

for (const way of ["Back from another page","a reload","Back from another place"] as const) {
  test(`${way} returns to the headline that was being read`, async ({page,isMobile}) => {
    const {title,before} = await readTo26(page,isMobile);
    if (way === "a reload") await page.reload();
    else if (way === "Back from another page") {
      // Without scrolling to it: the link stands below the last headline.
      await page.getByRole("link",{name:"Sources",exact:true}).evaluate(el => (el as HTMLElement).click());
      await expect(page.getByRole("heading",{level:1,name:"Sources and attributions"})).toBeVisible();
      await page.goBack();
    } else {
      await page.getByRole("button",{name:"Search",exact:true}).click();
      await page.getByRole("searchbox").fill("Tokyo");
      await page.getByRole("searchbox").press("Enter");
      await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toMatch(/^35\./);
      await expect(list(page).getByRole("link",{name:title,exact:true})).toHaveCount(0);
      await page.goBack();
    }
    await expect(list(page).getByRole("link",{name:title,exact:true})).toBeInViewport();
    await expect.poll(async () => Math.abs(await top(page,title) - before)).toBeLessThan(2);
    if (isMobile) await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent","full");
  });
}

for (const [topic,answer] of [["nothing-like-this","No headlines with “nothing-like-this” here."],["dispatch","Synthetic dispatch number"]] as const) {
  test(`a search for "${topic}" from partway down the list shows its answer`, async ({page,isMobile}) => {
    await readTo26(page,isMobile);
    // Real pages have a long column of region rows below the headlines, so a short answer leaves the list scrolled.
    await list(page).evaluate(el => { el.style.paddingBlockEnd = "4000px"; });
    await page.getByRole("button",{name:"Search",exact:true}).click();
    await page.getByRole("searchbox").fill(topic);
    await page.getByRole("searchbox").press("Enter");
    await expect(list(page).getByRole("button",{name:"Clear topic"})).toBeInViewport();
    await expect(list(page).getByText(answer).first()).toBeInViewport();
    if (topic === "nothing-like-this") await expect(list(page).getByRole("button",{name:/Search worldwide/})).toBeInViewport();
  });
}

test("after a click on the live globe, the place in the list belongs to the new area", async ({page,isMobile}) => {
  test.skip(isMobile,"a full drawer covers the globe on a phone");
  const {title} = await readTo26(page,isMobile);
  const globe = page.getByRole("region",{name:"Interactive globe"});
  const box = await globe.boundingBox();
  if (!box) throw new Error("no globe");
  await page.mouse.click(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30);
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).not.toBe("20,30");
  // Nothing was scrolled, and the entry already names the new area.
  await expect.poll(() => page.evaluate(() => {
    const {area} = (history.state as {glListPlace?:{area?:string}} | null)?.glListPlace ?? {};
    return area?.split("/")[0] === new URLSearchParams(location.search).get("ll");
  })).toBe(true);
  // The new area can order its headlines differently, so the row is measured where it stands now.
  const before = await top(page,title);
  await page.reload();
  await expect(list(page).getByRole("link",{name:title,exact:true})).toBeInViewport();
  await expect.poll(async () => Math.abs(await top(page,title) - before)).toBeLessThan(2);
});
