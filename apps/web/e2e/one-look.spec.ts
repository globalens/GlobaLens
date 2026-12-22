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

for (const width of [320, 360]) {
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
    const tops = await page.getByRole("banner").evaluate(bar => [...bar.querySelectorAll("a, nav button, summary")]
      .filter(el => el.getClientRects().length).map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; }));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(6);
  });
}

test("a search without an answer says the word and offers the whole world first", async ({page, isMobile}) => {
  await page.goto("/?ll=20,30&q=nothing-like-this");
  if (isMobile) await openList(page);
  const list = page.getByRole("region", {name: "Headlines from this area"});
  await expect(list.getByRole("status").filter({hasText: "nothing-like-this"})).toBeVisible();
  const buttons = await list.getByRole("button").allInnerTexts();
  expect(buttons.indexOf("Search worldwide")).toBe(1); // after the topic itself, which can be cleared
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
