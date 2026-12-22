import { expect, test } from "@playwright/test";
import { warmPixelsAt, withoutWebGL2 } from "./support";

test("number keys filter city lights and area headlines without rereading the point shard", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-11-30T00:09:00Z"));
  const pointReads: string[] = [];
  const titleReads: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/shards/")) pointReads.push(request.url());
    if (request.url().includes("/titles/")) titleReads.push(request.url());
  });
  await page.goto("/?story=sample#details");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:15_000});
  const city = page.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(city).toHaveCount(1);
  await expect(page.getByText("Data 9 min old")).toBeVisible();
  const details = page.locator("details").filter({hasText:"after it is published"});
  await details.locator("summary").click();
  await expect(details.locator("time")).toHaveAttribute("datetime","2026-11-30T00:00:00.000Z");
  await details.locator("summary").press("Escape");
  await expect(details).not.toHaveAttribute("open", "");
  const reads = pointReads.length, titles = titleReads.length;
  expect(reads).toBeGreaterThan(0);
  const hasLight = async () => {
    // The masthead can change height when the selected feed has no interval.
    const ring = await page.locator("[data-lens-ring]").boundingBox();
    if (!ring) throw new Error("expected a visible Lens ring");
    return (await warmPixelsAt(page,ring.x + ring.width/2,ring.y + ring.height/2)) > 2;
  };
  await expect.poll(hasLight).toBe(true);
  await page.keyboard.press("2");
  await expect(city).toHaveCount(0);
  await expect(page.getByText("No news yet")).toBeVisible();
  await expect(page.getByRole("button",{name:/Country/})).toHaveCount(0);
  await expect.poll(hasLight).toBe(false);
  expect(pointReads.length).toBe(reads);
  expect(titleReads.length).toBe(titles);
  const shared = new URL(page.url());
  expect(shared.searchParams.get("lang")).toBe("ar");
  // A first visit now centres a published, int16-quantized GDELT position.
  // Selecting a language must share that city within the wire precision.
  const [latitude,longitude] = (shared.searchParams.get("ll") ?? "").split(",").map(Number);
  expect(latitude).toBeCloseTo(20, 2);
  expect(longitude).toBeCloseTo(30, 2);
  expect(Number(shared.searchParams.get("z"))).toBeGreaterThan(0);
  expect(new URL(page.url()).hash).toBe("#details");
  await page.keyboard.press("1");
  await expect(city).toHaveCount(1);
  // The completed city object from the initial All query can serve English locally.
  expect(titleReads.length).toBe(titles);
  await expect(page.getByRole("button",{name:/Country/})).toHaveCount(1);
  await expect.poll(hasLight).toBe(true);
  await details.locator("summary").click();
  await expect(page.getByText("Most news shows up here about 2 hours after it is published.")).toBeVisible();
  await page.keyboard.press("0");
  await expect(page.getByText("Most news shows up here 1 to 2 hours after it is published.")).toBeVisible();
  expect(pointReads.length).toBe(reads);
  expect(new URL(page.url()).searchParams.get("story")).toBe("sample");
  expect(new URL(page.url()).searchParams.has("lang")).toBe(false);
});

test("shared coordinates, zoom and language restore after reload and browser history traversal", async ({page}) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/?story=sample&ll=50.45,30.52&z=4.5&lang=uk#detail");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible({timeout:15_000});
  const center = page.getByLabel("Middle of the ring");
  const radius = page.getByLabel("Reach of the ring");
  await expect(center).toHaveText("50.45° N 30.52° E");
  await expect(page.getByRole("combobox",{name:"Source language"})).toHaveValue("uk");
  const initialRadius = await radius.textContent();
  const length = await page.evaluate(() => history.length);
  await globe.press("[");
  await expect(radius).not.toHaveText(initialRadius ?? "");
  await expect.poll(() => new URL(page.url()).searchParams.get("z")).toBe("5");
  await page.keyboard.press("5");
  expect(new URL(page.url()).searchParams.get("lang")).toBe("ru");
  expect(new URL(page.url()).searchParams.get("story")).toBe("sample");
  expect(new URL(page.url()).hash).toBe("#detail");
  expect(await page.evaluate(() => history.length)).toBe(length);
  const afterZoom = await radius.textContent();
  await page.reload();
  await expect(globe).toBeVisible({timeout:15_000});
  await expect(center).toHaveText("50.45° N 30.52° E");
  await expect(radius).toHaveText(afterZoom ?? "");
  await expect(page.getByRole("combobox",{name:"Source language"})).toHaveValue("ru");
  // An existing history entry belongs to the router. Back/forward must restore each view.
  await page.evaluate(() => {
    const u = new URL(location.href); u.searchParams.set("ll","-5,20"); u.searchParams.set("lang","fr");
    history.pushState({...history.state, report:"preserved"}, "", u);
  });
  await page.goBack();
  await expect(center).toHaveText("50.45° N 30.52° E");
  await page.goForward();
  await expect(center).toHaveText("5.00° S 20.00° E");
  await expect(page.getByRole("combobox",{name:"Source language"})).toHaveValue("fr");
  await page.keyboard.press("4");
  expect(await page.evaluate(() => history.state.report)).toBe("preserved");
});

test("a shared view without WebGL keeps its longitude and queries the stated fallback radius", async ({page}) => {
  await withoutWebGL2(page);
  await page.goto("/?ll=-30,-150&z=7");
  await expect(page.locator("#gl-first-paint")).toHaveAttribute("src", "/globe/w150.svg");
  await expect(page.getByText("Showing reports that mention places within 3,000 km of the shared coordinates.")).toBeVisible();
  await expect(page.getByText("No headlines from here in this period.")).toBeVisible();
  await expect(page.getByRole("link", {name:"Synthetic city dispatch"})).toHaveCount(0);
});
