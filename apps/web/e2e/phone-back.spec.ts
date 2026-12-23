// On a phone an open pin is a step of its own: Back closes it and returns to the newspaper.
import {expect,test,type Page} from "@playwright/test";
import {warmPixelsAt} from "./support";

const STARTS = {"the ring's list":"/?ll=17.9,29&r=350", "a topic":"/?ll=20,30&z=4&q=dispatch"} as const;
type Start = keyof typeof STARTS;

const card = (page:Page) => page.getByRole("complementary", {name:"Placed using GDELT data"});
const close = (page:Page) => card(page).getByRole("button", {name:/Close/});
const drawer = (page:Page) => page.locator("[data-detent]");
const address = (page:Page) => new URL(page.url()).searchParams;
const steps = (page:Page) => page.evaluate(() => history.length);

async function open(page:Page, start:Start, detent:"half" | "full") {
  await page.setViewportSize({width:390, height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  if (start === "the ring's list") {
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    await page.route("**/data/now.json", route => route.fulfill({path:new URL("./fixtures/reader-scripts/now.json", import.meta.url).pathname}));
  }
  await page.goto("/attributions");
  await page.goto(STARTS[start] + "&drawer=" + detent);
  await expect(drawer(page)).toHaveAttribute("data-detent", detent);
  await expect(drawer(page)).toHaveAttribute("data-webgl", "ready");
}

/** The last row, so that the list has somewhere to return to. */
const lastButton = (page:Page) => page.getByRole("region", {name:"Headlines from this area"}).getByRole("button", {name:/Show on map/}).last();
const scrolled = (page:Page) => page.locator("#reader-headlines").getByRole("group", {name:"News from this area", exact:true})
  .evaluate(el => el.scrollTop + (el.parentElement?.scrollTop ?? 0));

for (const start of Object.keys(STARTS) as Start[]) {
  test(`Back closes the pin of a headline from ${start} and returns to its row, and Forward opens it again`, async ({page,isMobile}) => {
    test.skip(!isMobile, "the phone's Back");
    await open(page, start, "half");
    const show = lastButton(page);
    await show.scrollIntoViewIfNeeded();
    // The place is in the history entry a moment after the last scroll.
    await page.waitForTimeout(400);
    const position = await scrolled(page), before = await steps(page);
    if (start === "the ring's list") expect(position).toBeGreaterThan(0);
    const atRow = async () => {
      await expect(card(page)).toHaveCount(0);
      await expect(drawer(page)).toHaveAttribute("data-detent", "half");
      await expect(show).toBeFocused();
      await expect(show).toBeInViewport();
      await expect.poll(async () => Math.abs(await scrolled(page) - position)).toBeLessThan(2);
      expect(address(page).get("story")).toBeNull();
    };
    const pinned = async () => {
      await expect(card(page).getByRole("link")).toBeVisible();
      await expect(drawer(page)).toHaveAttribute("data-detent", "peek");
      expect(address(page).get("story")).toMatch(/^\d+\.\d+$/);
    };
    await show.tap();
    await pinned();
    await page.goBack();
    await atRow();
    await page.goForward();
    await pinned();
    await expect(close(page)).toBeFocused();
    await page.goBack();
    await atRow();

    // The page's own button goes back as well, so no step is left that does nothing.
    for (const way of ["button", "Escape"]) {
      await show.tap();
      await pinned();
      await expect(close(page)).toBeFocused();
      if (way === "button") await close(page).tap();
      else await page.keyboard.press("Escape");
      await atRow();
      expect(await steps(page)).toBe(before + 1);
    }
    // A reload on the pin keeps the way back.
    await page.goForward();
    await pinned();
    await page.reload();
    await pinned();
    await page.goBack();
    await atRow();
    await page.goBack();
    await expect(page).toHaveURL(/\/attributions$/);
  });
}

test("Back closes the pin of a pressed light and returns to the ring where it was", async ({page,isMobile}) => {
  test.skip(!isMobile, "the phone's Back");
  await open(page, "the ring's list", "half");
  const show = lastButton(page), centre = address(page).get("ll"), before = await steps(page);
  // Where the light is: the headline's own pin stands on it.
  await show.tap();
  const marker = await page.locator(".maplibregl-marker").boundingBox();
  await page.goBack();
  await expect(card(page)).toHaveCount(0);
  await expect(drawer(page)).toHaveAttribute("data-detent", "half");
  await page.getByRole("button", {name:/^(More map|Map)/}).first().tap();
  await expect(drawer(page)).not.toHaveAttribute("data-detent", "half");
  if (!marker) throw new Error("no pin");
  await page.waitForTimeout(400);
  const press = () => page.touchscreen.tap(marker.x + marker.width / 2, marker.y + marker.height / 2);
  await press();
  await expect(card(page).getByRole("link")).toBeVisible();
  // A light brings the ring to its place.
  expect(address(page).get("ll")).not.toBe(centre);
  await page.goBack();
  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => address(page).get("ll")).toBe(centre);
  await page.goForward();
  await expect(card(page).getByRole("link")).toBeVisible();
  const there = address(page).get("ll");
  // The button stays at the new place, which is a step of its own, and a reload does not bring the pin again.
  await close(page).tap();
  await expect(card(page)).toHaveCount(0);
  expect(address(page).get("ll")).toBe(there);
  expect(address(page).get("story")).toBeNull();
  await page.goBack();
  await expect.poll(() => address(page).get("ll")).toBe(centre);
  expect(await steps(page)).toBe(before + 1);
});

test("Back closes the pin of a topic's light and leaves the topic, and so does the button", async ({page,isMobile}) => {
  test.skip(!isMobile, "the phone's Back");
  await open(page, "a topic", "half");
  await expect(lastButton(page)).toBeAttached();
  const before = await steps(page), ring = await page.locator("[data-lens-ring]").boundingBox();
  if (!ring) throw new Error("no ring");
  const x = ring.x + ring.width / 2, y = ring.y + ring.height / 2;
  for (const way of ["Back", "button"]) {
    await expect.poll(() => warmPixelsAt(page, x, y)).toBeGreaterThan(60);
    // Two taps within half a second are a double tap, which zooms in.
    await page.waitForTimeout(600);
    await page.touchscreen.tap(x, y);
    await expect(card(page).getByRole("link")).toBeVisible();
    if (way === "Back") await page.goBack();
    else await close(page).tap();
    await expect(card(page)).toHaveCount(0);
    await expect(drawer(page)).toHaveAttribute("data-detent", "half");
    expect(address(page).get("q")).toBe("dispatch");
    await expect.poll(() => address(page).get("story")).toBeNull();
    expect(await steps(page)).toBe(before + 1);
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/attributions$/);
});

test("a shared link on a pin gets no step, and neither does a pin on a laptop", async ({page,isMobile}) => {
  if (isMobile) await open(page, "the ring's list", "half");
  else await page.goto(STARTS["a topic"]);
  await expect(drawer(page)).toHaveAttribute("data-webgl", "ready");
  const show = lastButton(page);
  if (isMobile) {
    await show.tap();
    await expect(card(page).getByRole("link")).toBeVisible();
    const link = page.url();
    // A new tab knows only the address.
    const tab = await page.context().newPage();
    await tab.route("**/data/now.json", route => route.fulfill({path:new URL("./fixtures/reader-scripts/now.json", import.meta.url).pathname}));
    await tab.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    await tab.goto(link);
    await expect(card(tab).getByRole("link")).toBeVisible();
    const before = await steps(tab);
    await close(tab).tap();
    await expect(card(tab)).toHaveCount(0);
    expect(await steps(tab)).toBe(before);
    expect(new URL(tab.url()).searchParams.get("ll")).toBe(new URL(link).searchParams.get("ll"));
    return;
  }
  const before = await steps(page), start = page.url();
  await show.click();
  await expect(card(page).getByRole("link")).toBeVisible();
  expect(await steps(page)).toBe(before);
  expect(page.url()).toBe(start);
  await close(page).click();
  await expect(show).toBeFocused();
});
