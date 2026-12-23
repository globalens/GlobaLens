// A shared link opens one published edition. It says so, and offers the latest.
import AxeBuilder from "@axe-core/playwright";
import {expect,test,type Page} from "@playwright/test";

const panel = (page:Page) => page.getByRole("complementary",{name:"News from this area"});
const headline = (page:Page) => page.getByRole("link",{name:"Synthetic city dispatch"});
const latest = (page:Page) => page.getByRole("button",{name:"See the latest",exact:true});

async function sharedLink(page:Page) {
  await page.goto("/?ll=20,30");
  await expect(headline(page)).toBeVisible();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  return page.getByRole("textbox",{name:"View link"}).inputValue();
}

test("an old shared link is a saved view, not a paused feed, and leads to the latest", async ({page,isMobile}) => {
  const link = new URL(await sharedLink(page));
  if (isMobile) link.searchParams.set("drawer","half");
  // A replayed hour belongs to the saved view, so the latest starts without it.
  link.searchParams.set("at","2026-11-30T00");
  link.searchParams.set("span","1");
  await page.goto(link.href);
  await expect(headline(page)).toBeVisible();
  await expect(panel(page).getByRole("button",{name:/Go back to the latest news/})).toBeVisible();
  await expect(panel(page).getByText(/^Saved view from .*30.*\./)).toBeVisible();
  await expect(page.getByText(/updates paused/i)).toHaveCount(0);
  await expect(page.locator("#data-clock-summary")).toContainText("Saved view");
  const axe = await new AxeBuilder({page}).include("#reader-headlines").analyze();
  expect(axe.violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  await expect(latest(page)).toHaveCount(1);
  await latest(page).click();
  await expect(panel(page).getByText(/^Saved view/)).toHaveCount(0);
  await expect(page.locator("#data-clock-summary")).toBeFocused();
  const url = new URL(page.url());
  for (const key of ["edition","at","span"]) expect(url.searchParams.has(key),key).toBe(false);
  await expect(panel(page).getByRole("button",{name:/Go back to the latest news/})).toHaveCount(0);
  expect(url.searchParams.get("ll")).toBe(link.searchParams.get("ll"));
  await expect(headline(page)).toBeVisible();

  await page.goBack();
  await expect(panel(page).getByText(/^Saved view/)).toBeVisible();
});

test("the phone peek names the saved view and keeps the way to the latest", async ({page,isMobile}) => {
  test.skip(!isMobile,"the peek is a phone detent");
  await page.goto(await sharedLink(page));
  await expect(headline(page)).toBeVisible();
  const clock = page.locator("#data-clock-summary");
  await expect(clock).toContainText("Saved view");
  await expect(clock.getByText(/^Saved ·/)).toBeVisible();
  await clock.tap();
  await latest(page).tap();
  await expect(clock).not.toContainText("Saved view");
});

for (const lost of ["index","headlines"] as const) {
  test(`a saved view whose ${lost} were deleted says so and offers only the latest`, async ({page}) => {
    const link = await sharedLink(page);
    const deleted = lost === "index" ? "**/data/reader-search/v2/*/now.json" : "**/data/live/**";
    await page.route(deleted,route => route.fulfill({status:404,body:""}));
    await page.goto(link);
    await expect(panel(page).getByText("This saved view is no longer available.")).toBeVisible();
    await expect(page.getByRole("button",{name:/Retry/})).toHaveCount(0);
    await expect(page.getByText(/updates paused/i)).toHaveCount(0);
    await page.unroute(deleted);
    await latest(page).click();
    await expect(headline(page)).toBeVisible();
  });
}

test("a saved view ends when its oldest hour is deleted, which the share box says before it is sent", async ({page}) => {
  await page.route("**/data/now.json",route =>
    route.continue({url:new URL("moving-list/two-hours.json",route.request().url()).href}));
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("link",{name:"Synthetic dispatch number 60",exact:true})).toBeAttached();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  await expect(page.getByRole("dialog").getByText(/It works for about a day\./)).toBeVisible();
  const link = await page.getByRole("textbox",{name:"View link"}).inputValue();

  // Each hour's file goes 48 hours after it was written, so the oldest one goes first.
  const get = async (key:string) => (await page.request.get("/data/" + key)).json();
  const pass = await get((await get("moving-list/two-hours.json")).manifest);
  const {hours} = await get(pass.hour) as {hours:{hour:string; points:{key:string}}[]};
  expect(hours.map(({hour}) => hour)).toEqual(["2026-11-29T22:00:00Z","2026-11-30T00:00:00Z"]);
  const kept:string[] = [];
  page.on("response",response => {if (response.ok()) kept.push(response.url());});
  await page.route("**/data/" + hours[0]?.points.key,route => route.fulfill({status:404,body:""}));
  await page.goto(link);
  await expect(panel(page).getByText("This saved view is no longer available.")).toBeVisible();
  await expect(panel(page).getByText("Links to a view last about a day.")).toBeVisible();
  await expect(latest(page)).toBeVisible();
  expect(kept.some(url => url.endsWith(pass.hour))).toBe(true);
});

test("a saved view that could not be reached can be tried again", async ({page}) => {
  const link = await sharedLink(page);
  await page.route("**/data/reader-search/v2/*/now.json",route => route.abort());
  await page.goto(link);
  await expect(panel(page).getByText("Couldn’t load this saved view.")).toBeVisible();
  await expect(latest(page)).toBeVisible();
  await page.unroute("**/data/reader-search/v2/*/now.json");
  await panel(page).getByRole("button",{name:"Retry",exact:true}).click();
  await expect(headline(page)).toBeVisible();
});

test.describe("west of Greenwich", () => {
  test.use({timezoneId:"America/Los_Angeles"});
  test("the top bar and the notice give a saved view the same day", async ({page,isMobile}) => {
    const link = new URL(await sharedLink(page));
    if (isMobile) link.searchParams.set("drawer","half");
    await page.goto(link.href);
    await expect(panel(page).getByText(/^Saved view from .*29.*\./)).toBeVisible();
    await expect(page.locator("#data-clock-summary")).toContainText("29 Nov");
  });
});
