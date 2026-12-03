import { expect, test } from "@playwright/test";
import { nowJson, serveNow, warmPixelsAt } from "./support";

test("the interactive map replaces the SVG, changes aperture and responds to the keyboard", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  const globe = page.getByRole("region", { name: "Interactive globe" });
  await expect(globe).toBeVisible({ timeout: 15_000 });
  const aperture = page.getByLabel("Lens radius");
  await expect(aperture).toContainText(/3,?000 km/);
  await expect(page.getByLabel("Lens centre")).toHaveText("20.00° N 30.00° E");
  await expect(page.getByText("Fixture region, Fixture country")).toBeVisible();
  await globe.focus();
  await globe.press("[");
  await expect(aperture).not.toContainText(/3,?000 km/);
  const coordinates = page.getByLabel("Lens centre");
  const before = await coordinates.innerText();
  await globe.press("ArrowLeft");
  await expect(coordinates).not.toHaveText(before);
  await expect(page.getByRole("link", { name: "OpenStreetMap contributors" })).toBeVisible();
  await expect(page.locator("#gl-first-paint")).toHaveCSS("opacity", "0");
});

test("the city fixture draws a visible attention disc at the ring centre", async ({page}, info) => {
  await page.goto("/");
  const map = page.getByRole("region", {name:"Interactive globe"});
  await expect(map).toBeVisible({timeout:15_000});
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toHaveCount(1);
  const size = page.viewportSize();
  if (!size) throw new Error("viewport missing");
  const desktop = info.project.name === "desktop";
  const x = desktop ? (size.width + 360) / 2 : size.width / 2;
  const y = desktop ? (size.height + 44) / 2 : (size.height + 48 - 120) / 2;
  await expect.poll(() => warmPixelsAt(page,x,y), {timeout:8_000}).toBeGreaterThan(2);
});

test("the SVG returns if the active map loses its context", async ({ page }) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  const map = page.getByRole("region", {name:"Interactive globe"});
  await expect(map).toBeVisible();
  await map.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    const extension = canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("missing context loss extension");
    extension.loseContext();
  });
  await expect(page.locator("#gl-first-paint")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toHaveCount(0);
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toHaveCount(1);
});

test("aperture stops at the lower bound as high-zoom tiles fail", async ({page}) => {
  let requests = 0;
  await page.route("https://tiles.openfreemap.org/**", route => { requests++; return route.abort(); });
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  const map = page.getByRole("region",{name:"Interactive globe"});
  await expect(map).toBeVisible();
  for (let i=0; i<34; i++) await map.press("[");
  await expect(page.getByLabel("Lens radius")).toHaveText("≈ 1 km");
  await expect(page.getByText("Showing the low-detail map.")).toBeVisible();
  expect(requests).toBeGreaterThan(0);
  await expect(page.getByRole("link",{name:"Protomaps"})).toBeVisible();
});

test("the phone preview fits the duplicate badge and exposes the drawer action", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the preview is a phone detent");
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.goto("/");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:15_000});
  const badge = page.getByText("+1 copy · 2 outlets");
  const handle = page.getByRole("button", {name:"Show more of the list"});
  await expect(badge).toBeVisible();
  const box = await badge.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("missing preview geometry");
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  await expect(handle).toContainText("Show more");
  await handle.click();
  await expect(page.getByRole("link", {name:"Synthetic city dispatch"})).toBeVisible();
  await expect(badge).toBeVisible();
});

test("one-finger rotation on the phone settles the geographic view and preserves it on reload", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "this gesture requires a touch viewport");
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/");
  const globe = page.getByRole("region", { name: "Interactive globe" });
  await expect(globe).toBeVisible({ timeout: 15_000 });
  const centre = page.getByLabel("Lens centre");
  await expect(centre).toHaveText("20.00° N 30.00° E");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 170, y: 310 }] });
  for (const x of [180, 195, 215, 230]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: 310 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: []});
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBeTruthy();
  await expect(centre).not.toHaveText("20.00° N 30.00° E");
  const settled = await centre.innerText();
  await page.reload();
  await expect(globe).toBeVisible({ timeout: 15_000 });
  await expect(centre).toHaveText(settled);
});


test("a dot previews its own headline, opens its source and can be dismissed with the keyboard", async ({page}) => {
  await page.goto("/?ll=20,30&z=4");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible();
  await expect(page.getByRole("link", {name:"Synthetic city dispatch"})).toBeAttached();
  const box = await globe.boundingBox();
  if (!box) throw new Error("map canvas has no dimensions");
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x,y);
  const card = page.getByRole("complementary", {name:"Headline at this point"});
  await expect(card).toContainText("Synthetic city dispatch");
  await page.mouse.click(x,y);
  await expect(card.getByRole("link", {name:"Synthetic city dispatch"})).toHaveAttribute("href", /^https?:/);
  await card.getByRole("button", {name:"Close map headline"}).focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);
});
