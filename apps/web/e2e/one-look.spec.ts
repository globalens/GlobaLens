// The rules of the one look that a picture would not catch when they break.
import { expect, test } from "@playwright/test";
import { openList } from "./support";

const reach = (page: import("@playwright/test").Page) => page.getByText(/^News within [\d,]+ km of$/);

test.beforeEach(async ({page}) => { await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z")); });

test("opening the list does not change the area it covers", async ({page, isMobile}) => {
  test.skip(!isMobile, "the drawer is the phone layout");
  await page.goto("/?ll=20,30&z=5");
  await expect(page.getByRole("region", {name: "Interactive globe"})).toBeVisible({timeout: 15_000});
  await expect(reach(page)).toBeVisible();
  const before = await reach(page).innerText();
  const radius = async () => Number(new URL(page.url()).searchParams.get("r"));
  const more = page.getByRole("button", {name: "More news", exact: true});
  await more.press("Enter");
  await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent", "half");
  await expect.poll(radius).toBeGreaterThan(0);
  const half = await radius();
  await expect(reach(page)).toHaveText(before);
  await more.press("Enter");
  await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent", "full");
  await page.waitForTimeout(500);
  await expect(reach(page)).toHaveText(before);
  expect(Math.abs(await radius() - half)).toBeLessThan(0.05);
});

/** How far apart the middles of the brand, the tools and the clock are. On one line they are level. */
const barSpread = (page: import("@playwright/test").Page) => page.getByRole("banner").evaluate(bar => {
  const middles = [...bar.querySelectorAll("a, nav button, summary")].filter(el => el.getClientRects().length)
    .map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
  return Math.max(...middles) - Math.min(...middles);
});

for (const width of [320, 360, 375]) {
  test(`a phone of ${width}px keeps the top bar on one line and never cuts a place name`, async ({page, isMobile}) => {
    test.skip(!isMobile, "phone widths");
    await page.setViewportSize({width, height: 640});
    for (const [ll, name] of [["34.05,-118.24", "Los Angeles"], ["-33.92,151.18", "Sydney"], ["-25.28,-57.63", "Asunción"]] as const) {
      await page.goto(`/?ll=${ll}&z=6`);
      const heading = page.getByRole("heading", {level: 2, name: new RegExp(name)});
      await expect(heading).toBeVisible();
      expect(await heading.evaluate(el => {
        const box = el.getBoundingClientRect();
        return [el, ...el.querySelectorAll("*")].every(part => {
          const range = document.createRange();
          range.selectNodeContents(part);
          const text = range.getBoundingClientRect();
          return getComputedStyle(part).textOverflow !== "ellipsis" && text.right <= innerWidth && text.bottom <= box.bottom + 4;
        });
      })).toBe(true);
    }
    expect(await barSpread(page)).toBeLessThan(6);
    // Old news says so, and since when. That is longer than an age.
    await page.clock.setFixedTime(new Date("2026-12-03T16:30:00Z"));
    await page.reload();
    const clock = page.locator("#data-clock-summary");
    await expect(clock).toHaveAccessibleName(/Updates paused.*30 Nov/);
    if (width >= 360) await expect(clock.getByText(/^Paused/)).toBeVisible();
    expect(await barSpread(page)).toBeLessThan(6);
  });
}

test("a search without an answer says the word and offers the whole world first", async ({page, isMobile}) => {
  await page.goto("/?ll=20,30&q=nothing-like-this");
  if (isMobile) await openList(page);
  const list = page.getByRole("region", {name: "Headlines from this area"});
  await expect(list.getByRole("status").filter({hasText: "nothing-like-this"})).toBeVisible();
  const buttons = await list.getByRole("button").allInnerTexts();
  expect(buttons.indexOf("Search worldwide")).toBe(1); // after the topic itself, which can be cleared
  // The ring holds other news, so the way on is to drop the word. The view stays.
  await expect(list.getByRole("button", {name: /nearest report/})).toHaveCount(0);
  const before = new URL(page.url()).searchParams.get("ll");
  await list.getByRole("button", {name: /^Show all news (near .+|here)$/}).click();
  await expect(list.getByRole("link", {name: "Synthetic city dispatch"})).toBeVisible();
  const {searchParams} = new URL(page.url());
  expect(searchParams.get("q")).toBeNull();
  expect(searchParams.get("ll")).toBe(before);
});

test("a search where the ring holds nothing at all offers the nearest report", async ({page, isMobile}) => {
  await page.goto("/?ll=-30,-130&z=4&q=nothing-like-this");
  if (isMobile) await openList(page);
  const list = page.getByRole("region", {name: "Headlines from this area"});
  await expect(list.getByRole("button", {name: /nearest report/})).toBeVisible();
  await expect(list.getByRole("button", {name: /^Show all news/})).toHaveCount(0);
});

for (const [width, height] of [[640, 360], [667, 375]] as const) {
  test(`the close button stands free of the Timeline's first row at ${width}×${height}`, async ({page, isMobile}) => {
    test.skip(!isMobile, "a phone held sideways");
    await page.setViewportSize({width, height});
    await page.goto("/?ll=20,30");
    await page.getByRole("button", {name: "Timeline", exact: true}).click();
    const time = page.getByRole("dialog", {name: "Explore the day"});
    const latest = time.getByRole("button", {name: "Latest", exact: true}), close = time.getByRole("button", {name: "Close", exact: true});
    await expect(latest).toBeVisible();
    for (const word of ["Latest", "Full day"]) { // "Full day" is the word of a site that shows one saved day.
      await latest.or(time.getByRole("button", {name: "Full day", exact: true})).evaluate((el, text) => { el.textContent = text; }, word);
      const [a, b] = [await time.getByRole("button", {name: word, exact: true}).boundingBox(), await close.boundingBox()];
      if (!a || !b) throw new Error("Missing buttons");
      expect(a.x + a.width).toBeLessThanOrEqual(b.x - 4);
    }
  });
}

test("with the Timeline open on a phone the numbers stand on their dark strip", async ({page, isMobile}) => {
  test.skip(!isMobile, "a large screen keeps the globe clear of the numbers");
  await page.goto("/?ll=20,30");
  const strip = () => page.locator("[data-lens-readout] p[role=region]").evaluate(el => Number(getComputedStyle(el, "::before").opacity));
  await expect(page.locator("[data-lens-readout]")).toContainText("in the ring");
  expect(await strip()).toBe(0);
  await page.getByRole("button", {name: "Timeline", exact: true}).click();
  await expect.poll(strip).toBe(1);
  await page.getByRole("dialog", {name: "Explore the day"}).getByRole("button", {name: "Close", exact: true}).click();
  await expect.poll(strip).toBe(0);
});

test("the Timeline stands under the map and beside or above the list, never over it", async ({page}) => {
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("region", {name: "Interactive globe"})).toBeVisible({timeout: 15_000});
  await page.getByRole("button", {name: "Timeline", exact: true}).click();
  const time = page.getByRole("dialog", {name: "Explore the day"});
  await expect(time).toBeVisible();
  const [dock, ring, list] = [await time.boundingBox(), await page.locator("[data-lens-ring]").boundingBox(),
    await page.getByRole("complementary", {name: "News from this area"}).boundingBox()];
  if (!dock || !ring || !list) throw new Error("Missing Timeline, ring or list");
  expect(ring.y + ring.height).toBeLessThanOrEqual(dock.y);
  expect(dock.x + dock.width <= list.x + 1 || dock.y + dock.height <= list.y + 1).toBe(true);
});

test("an ocean is a place the news comes from, and the nearest report has a name", async ({page, isMobile}) => {
  await page.goto("/?ll=-30,-130&z=4");
  await expect(page.getByText("News from the", {exact: true})).toBeVisible({timeout: 15_000});
  await expect(page.getByRole("heading", {level: 2, name: "South Pacific Ocean"})).toBeVisible();
  if (isMobile) await openList(page);
  const nearest = page.getByRole("button", {name: /Go to the nearest report/});
  await expect(nearest).toBeVisible();
  await expect(nearest).not.toContainText("°");
  await expect(nearest).toContainText(/km/);
});

for (const route of ["/attributions", "/stats", "/cost", "/privacy"]) {
  test(`${route} wears the globe page's masthead and paper`, async ({page}) => {
    const look = () => page.evaluate(() => {
      const bar = document.querySelector("header"), brand = bar?.querySelector("a");
      if (!bar || !brand) throw new Error("Missing masthead");
      const [b, a] = [getComputedStyle(bar), getComputedStyle(brand)];
      return [b.backgroundColor, b.color, bar.getBoundingClientRect().height, a.fontFamily, a.fontSize, brand.getBoundingClientRect().x];
    });
    await page.goto("/");
    const globe = await look();
    await page.goto(route);
    expect(await look()).toEqual(globe);
    await expect(page.getByRole("navigation").getByRole("link", {name: /./}).and(page.locator("[aria-current=page]"))).toHaveCount(1);
  });
}
