// A click on the still globe and a saved place in the list both answer once the page has loaded.
// The click is the newer wish, so it decides where the reader is.
import {expect,test,type Page} from "@playwright/test";
import { openList } from "./support";

const rows = (page:Page) => page.getByRole("region",{name:"Headlines from this area"}).locator("li:has(> a)");
const savedStory = (page:Page) => page.evaluate(() =>
  (history.state as {glListPlace?:{story:string}} | null)?.glListPlace?.story ?? null);

async function readPartway(page:Page, isMobile:boolean) {
  await page.route("**/data/now.json",route =>
    route.continue({url:new URL("moving-list/first.json",route.request().url()).href}));
  await page.goto("/?ll=20,30");
  await expect(rows(page)).toHaveCount(50);
  if (isMobile) await openList(page);
  await expect(async () => {
    await rows(page).nth(25).evaluate(el => el.scrollIntoView({block:"center"}));
    await expect(rows(page).nth(25)).toBeInViewport({timeout:500});
  }).toPass();
  await expect.poll(() => savedStory(page)).not.toBeNull();
  await page.waitForTimeout(400);
}

/** Reload with the scripts and the map held back, and press the still globe before the list is there. */
async function reloadAndPress(page:Page) {
  let start = () => {}, draw = () => {};
  const scripts = new Promise<void>(resolve => { start = resolve; });
  const tiles = new Promise<void>(resolve => { draw = resolve; });
  await page.route("**/_next/static/**/*.js",async route => { await scripts; await route.continue(); });
  await page.route("**/data/basemap/**",async route => { await tiles; await route.continue(); });
  await page.reload({waitUntil:"commit"});
  const picture = page.locator("#gl-first-paint");
  await expect(picture).toHaveAttribute("src",/./);
  const box = await picture.boundingBox();
  if (!box) throw new Error("no still picture");
  await page.mouse.click(box.x + box.width / 2 + box.width / 2.16 / 4, box.y + box.height / 2);
  expect(await page.evaluate(() => document.documentElement.dataset["globePress"])).toBeTruthy();
  return {start, draw};
}

test("a click on the still globe wins over the headline a reload would return to", async ({page,isMobile}) => {
  await readPartway(page,isMobile);
  const before = await savedStory(page);
  const {start,draw} = await reloadAndPress(page);
  start();
  await expect(rows(page).first()).toBeAttached();
  draw();
  await expect(page.getByRole("region",{name:"Interactive globe",includeHidden:true})).toBeAttached({timeout:20_000});
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toMatch(/^19\./);
  await page.waitForTimeout(600);
  // The drawer has not come up over the globe that was pressed, and the old place is gone from this entry.
  if (isMobile) await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent","peek");
  await expect(page.getByRole("region",{name:"Interactive globe"})).toBeVisible();
  expect(await savedStory(page)).not.toBe(before);
});
