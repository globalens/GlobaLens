import {expect, test} from "@playwright/test";
import {warmPixelsAt} from "./support";

test("only a listed city headline can be hovered and pinned during a topic search", async ({page}) => {
  await page.goto("/?ll=20,30&z=4&q=dispatch");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  const headline = page.getByRole("link", {name:"Synthetic city dispatch"});
  await expect(headline).toBeAttached();
  const meter = page.getByRole("region",{name:"News inside the ring"});
  await expect(meter).toContainText("1 headline with this topic");
  await expect(meter).toContainText("2 outlets");
  const centrePixels = async () => {
    const box = await globe.boundingBox();
    if (!box) throw new Error("Missing globe bounds");
    return warmPixelsAt(page,box.x + box.width / 2,box.y + box.height / 2);
  };
  const card = page.getByRole("complementary", {name:"Placed using GDELT data"});
  await expect.poll(centrePixels).toBeGreaterThan(60);
  await globe.hover();
  await expect(card).toContainText("Synthetic city dispatch");
  await globe.click();
  await expect(card.getByRole("link")).toHaveAttribute("href", await headline.first().getAttribute("href") ?? "");
  await expect(page.getByRole("button", {name:"Close map headline"})).toBeAttached();

  await page.getByRole("button",{name:"Search",exact:true}).click();
  const field = page.getByRole("searchbox");
  // "patch" occurs within the displayed word "dispatch" only.
  await field.fill("patch");
  await field.press("Enter");
  await expect(page.getByText("Found no headlines with “patch” on this day’s map.")).toBeAttached();
  await expect(card).toHaveCount(0);
  await expect.poll(centrePixels).toBe(0);
  await globe.hover();
  await globe.click();
  await expect(card).toHaveCount(0);

  await page.getByRole("button",{name:"Clear topic"}).click();
  await expect(headline).toBeAttached();
  // The newspaper can finish before the smaller unfiltered disc reaches the canvas.
  await expect.poll(centrePixels).toBeGreaterThan(0);
  await globe.click();
  await expect(card.getByRole("link")).toBeAttached();
});

test("a listed headline whose hour is not loaded has its light and its button, which open its card", async ({page}) => {
  // The index names reports that the loaded hours do not hold.
  await page.route("**/reader-search/v3/*/rows-*.json", async route => {
    const response = await route.fetch();
    const rows = await response.json() as [string, number, string, unknown, [number, number, ...unknown[]][]][];
    for (const [,,,, reports] of rows) for (const report of reports) report[1] += 1_000_000;
    await route.fulfill({response, json:rows});
  });
  const start = "/?ll=20,30&z=4&q=dispatch";
  await page.goto(start);
  const list = page.getByRole("region", {name:"Headlines from this area"});
  const pin = list.getByRole("button", {name:/Show on map/}).first();
  await expect(pin).toBeAttached();
  const globe = page.getByRole("region", {name:"Interactive globe"});
  const box = await globe.boundingBox();
  if (!box) throw new Error("Missing globe bounds");
  await expect.poll(() => warmPixelsAt(page,box.x + box.width / 2,box.y + box.height / 2)).toBeGreaterThan(60);
  const story = () => new URL(page.url()).searchParams;
  const card = page.getByRole("complementary", {name:"Placed using GDELT data"});
  for (const press of [() => pin.click(), () => globe.click()]) {
    await press();
    await expect.poll(() => story().get("story")).toMatch(/^\d+\.1\d{6}$/);
    await expect(card.getByRole("link", {name:"Synthetic city dispatch"})).toBeVisible();
    // The subject and the time are still the reader's.
    expect([story().get("q"), story().get("at"), story().get("span")]).toEqual(["dispatch", null, null]);
    await card.getByRole("button", {name:"Close map headline"}).click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => story().get("q")).toBe("dispatch");
    await expect(pin).toBeAttached();
    await expect.poll(() => warmPixelsAt(page,box.x + box.width / 2,box.y + box.height / 2)).toBeGreaterThan(60);
  }
});

test("failed title loads have no topic marks, and retry and language changes update the visible point", async ({page}) => {
  // The ring asks the index of the day first, and reads the titles themselves when it does not load.
  await page.route(/\/(titles|reader-search)\//,route => route.abort());
  await page.goto("/?ll=20,30&z=4&q=dispatch");
  const section = page.getByRole("region", {name:"Headlines from this area"});
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible({timeout:15_000});
  const box = await globe.boundingBox();
  if (!box) throw new Error("Missing globe bounds");
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await expect(section.getByRole("button", {name:"Retry"})).toBeAttached();
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeLessThan(20);
  await page.unroute(/\/(titles|reader-search)\//);
  await section.getByRole("button", {name:"Retry"}).click();
  await expect(section.getByRole("link", {name:"Synthetic city dispatch"})).toBeAttached();
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeGreaterThan(60);
  await globe.focus();
  await page.keyboard.press("2");
  // No headline here is in that language. The list goes on worldwide, and the map keeps to the ring.
  await expect(section.getByRole("list", {name:"Worldwide headlines"})).toBeAttached();
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeLessThan(20);
  await page.keyboard.press("1");
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeGreaterThan(60);
});

test("a restored location and historical hour clear the preceding topic pin", async ({page}) => {
  await page.goto("/?ll=20,30&z=4&q=dispatch");
  const section = page.getByRole("region", {name:"Headlines from this area"});
  const card = page.getByRole("complementary", {name:"Placed using GDELT data"});
  const pin = section.getByRole("button", {name:/Show on map/}).first();
  await expect(pin).toBeAttached();
  await pin.click();
  await expect(card.getByRole("link")).toBeAttached();
  // Exercise the same popstate restore used by Back and Forward across shared views.
  for (const params of ["ll=-35,140", "ll=20,30", "at=2026-11-28T00&span=1"]) {
    await page.evaluate(query => {
      const url = new URL(location.href);
      for (const [key,value] of new URLSearchParams(query)) url.searchParams.set(key,value);
      history.pushState(history.state,"",url);
      dispatchEvent(new PopStateEvent("popstate"));
    },params);
    if (params === "ll=20,30") {
      await expect(pin).toBeAttached();
      await pin.click();
      await expect(card.getByRole("link")).toBeAttached();
    } else {
      await expect(card).toHaveCount(0);
      await expect(section.getByText(/^No headlines with “dispatch” here( yet| at this time)?[.,]/)).toBeAttached();
      // What is listed now comes from the whole world, not from the area the map left.
      const pins = section.getByRole("button", {name:/Show on map/});
      const world = section.getByRole("list", {name:"Worldwide headlines"}).getByRole("button", {name:/Show on map/});
      await expect.poll(async () => await pins.count() - await world.count()).toBe(0);
    }
  }
});
