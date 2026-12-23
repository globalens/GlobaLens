import { readFileSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";
import { nowJson, serveNow, visibleMap, warmPixelsAt, openList } from "./support";

test("the interactive map replaces the SVG, changes aperture and responds to the keyboard", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await serveNow(page, { body: nowJson(Date.now()) });
  await page.goto("/?ll=20,30");
  const globe = page.getByRole("region", { name: "Interactive globe" });
  await expect(globe).toBeVisible({ timeout: 15_000 });
  const aperture = page.getByLabel("Reach of the ring");
  await expect(aperture).toContainText(/3,?000 km/);
  await expect(page.getByLabel("Middle of the ring")).toHaveText("20.00° N 30.00° E");
  await expect(page.getByText("Fixture region, Fixture country")).toBeVisible();
  await globe.focus();
  await globe.press("[");
  await expect(aperture).not.toContainText(/3,?000 km/);
  const coordinates = page.getByLabel("Middle of the ring");
  const before = await coordinates.innerText();
  await globe.press("ArrowLeft");
  await expect(coordinates).not.toHaveText(before);
  const longitude = () => Math.abs(Number(new URL(page.url()).searchParams.get("ll")?.split(",")[1]));
  // The address follows the camera within a quarter of a second.
  await expect.poll(longitude).not.toBe(30);
  const smallStep = Math.abs(30 - longitude());
  expect(smallStep).toBeLessThan(5);
  const after = longitude();
  await globe.press("Shift+ArrowLeft");
  await expect.poll(() => Math.abs(after - longitude())).toBeGreaterThan(smallStep * 2);
  await expect(page.getByRole("link", { name: "OpenStreetMap contributors" })).toBeVisible();
  await expect(page.locator("#gl-first-paint")).toHaveCSS("opacity", "0");
});

test("a close shared link opens while the public tile server is silent", async ({page}) => {
  let asked = 0;
  // The request is never answered.
  await page.route("https://tiles.openfreemap.org/**", () => { asked++; });
  await page.goto("/?ll=20,30&z=8");
  await expect(page.getByLabel("Middle of the ring")).toHaveText("20.00° N 30.00° E");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible();
  expect(asked).toBeGreaterThan(0);
});

test("the desktop wheel scrolls the paper over space and zooms over the globe", async ({page}, info) => {
  test.skip(info.project.name !== "desktop", "ordinary wheel input uses the desktop layout");
  await page.setViewportSize({width:800, height:620});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  const pointer = new URL("./fixtures/reader-scripts/now.json", import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({path:pointer.pathname}));
  await page.goto("/?ll=20,30");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible({timeout:15_000});
  const paper = page.getByRole("complementary", {name:"News from this area"});
  await expect(paper.locator("li > a")).toHaveCount(6);
  expect(await paper.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  const scroll = () => paper.evaluate(el => el.scrollTop);
  const view = () => new URL(page.url()).searchParams.get("z");
  const initialZoom = view();
  const ring = await page.locator("[data-lens-ring]").boundingBox();
  if (!ring) throw new Error("The Lens ring is not visible");
  const midY = ring.y + ring.height / 2;

  await page.mouse.move(80, midY);
  await page.mouse.wheel(0, 200);
  await expect.poll(scroll).toBeGreaterThan(0);
  expect(view()).toBe(initialZoom);

  await page.mouse.move(80, midY);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -135);
  await page.keyboard.up("Control");
  await expect.poll(view).not.toBe(initialZoom);
  const pinchZoom = view();

  await page.mouse.move(ring.x + ring.width / 2, midY);
  await page.mouse.wheel(0, -135);
  await expect.poll(view).not.toBe(pinchZoom);
  const wheelZoom = view();
  await globe.press("[");
  await expect.poll(view).not.toBe(wheelZoom);
});

test("the city fixture draws a visible attention disc at the ring centre", async ({page}) => {
  await page.goto("/");
  const map = page.getByRole("region", {name:"Interactive globe"});
  await expect(map).toBeVisible({timeout:15_000});
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toHaveCount(1);
  const ring = await page.locator("[data-lens-ring]").boundingBox();
  if (!ring) throw new Error("the map has no visible Lens ring");
  const x = ring.x + ring.width/2, y = ring.y + ring.height/2;
  await expect.poll(() => warmPixelsAt(page,x,y), {timeout:8_000}).toBeGreaterThan(2);
  expect(await warmPixelsAt(page,x+28,y)).toBe(0);
});

test("the SVG returns if the active map loses its context", async ({ page }) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  const map = page.getByRole("region", {name:"Interactive globe"});
  await expect(map).toBeVisible({timeout: 15_000});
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
  await page.goto("/?ll=20,30&z=12");
  const map = page.getByRole("region",{name:"Interactive globe"});
  await expect(map).toBeVisible({timeout:15_000});
  for (let i=0; i<7; i++) await map.press("[");
  await expect(page.getByLabel("Reach of the ring")).toHaveText("within 1 km");
  await expect(page.getByText("Showing the low-detail map.")).toBeVisible();
  expect(requests).toBeGreaterThan(0);
  await expect(page.getByRole("link",{name:"Protomaps"})).toBeVisible();
  const headlines = page.getByRole("region",{name:"Headlines from this area"});
  await expect(headlines.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});

for (const [width, height, latitude, placement] of [[320, 568, 19.77, "below"], [390, 844, 20, "above"]] as const) {
  test(`the low-detail notice leaves the ${placement}-marker phone card reachable at ${width}px`, async ({page}, info) => {
    test.skip(info.project.name !== "phone", "the phone card has a compact layout");
    await page.setViewportSize({width, height});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.route("https://tiles.openfreemap.org/**", route => route.abort());
    await page.goto(`/?ll=${latitude},30&r=32`);
    const warning = "Showing the low-detail map.";
    await expect(page.getByText(warning, {exact:true})).toBeVisible({timeout:15_000});
    await openList(page);
    await page.getByRole("button", {name:/Show on map/}).first().tap();

    const card = page.getByRole("complementary", {name:"Placed using GDELT data"});
    await expect(card).toBeVisible();
    await expect(card.locator("..")).toHaveAttribute("data-pin-card", placement);
    await expect(card.getByText(/^(Near |[\d,]+ km from )/)).toBeVisible();
    await expect(card.getByText("Placed here using GDELT data. The report may only mention this place.", {exact:true})).toBeVisible();
    const hit = (target: Locator) => target.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    const close = card.getByRole("button", {name:"Close map headline"});
    const title = card.getByRole("link", {name:"Synthetic city dispatch"});
    const notice = card.getByText(warning, {exact:true});
    await expect(notice).toBeAttached();
    const outlet = card.getByText("second.example", {exact:true});
    for (const target of [title, outlet, notice, close]) {
      await target.scrollIntoViewIfNeeded();
      await expect.poll(() => hit(target)).toBe(true);
    }
    await expect(page.getByText(warning, {exact:true}).filter({visible:true})).toHaveCount(1);

    const marker = page.locator(".maplibregl-marker");
    const about = page.getByRole("button", {name:"About this map"});
    const onScreen = await marker.boundingBox();
    const cardBox = await card.boundingBox();
    if (!onScreen || !cardBox) throw new Error("Missing selected point or story card");
    expect(onScreen.y).toBeGreaterThan(0);
    expect(onScreen.y + onScreen.height).toBeLessThan(height);
    if (placement === "above") expect(cardBox.y + cardBox.height).toBeLessThan(onScreen.y);
    else expect(onScreen.y + onScreen.height).toBeLessThan(cardBox.y);
    await expect.poll(() => hit(about)).toBe(true);
    await close.tap();
    await expect(card).toBeHidden();
  });
}

for (const [width, height] of [[320, 568], [390, 844]] as const) {
  test(`the ${width}px Timeline card cues the remaining story and scrolls by touch`, async ({page}, info) => {
    test.skip(info.project.name !== "phone", "this gesture requires a touch viewport");
    await page.setViewportSize({width, height});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.route("https://tiles.openfreemap.org/**", route => route.abort());
    await page.goto("/?ll=20,30&z=8");
    const warning = "Showing the low-detail map.";
    await expect(page.getByText(warning, {exact:true})).toBeVisible();
    await page.getByRole("button", {name:/Show on map/}).first().tap();

    const card = page.getByRole("complementary", {name:"Placed using GDELT data"});
    const title = card.getByRole("link", {name:"Synthetic city dispatch"});
    await expect(title).toHaveAttribute("href", /^https?:/);
    const cue = card.getByText("More below", {exact:false});
    if (width === 390) await expect(cue).toBeHidden();
    await page.getByRole("button", {name:"Timeline", exact:true}).tap();
    await expect(page.getByRole("slider")).toBeVisible();
    await expect(cue).toBeInViewport({ratio:1});

    const scrollport = card.locator("[tabindex='0']");
    const box = await scrollport.boundingBox();
    if (!box) throw new Error("Missing story scrollport");
    const cdp = await page.context().newCDPSession(page);
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height - 3);
    await cdp.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x, y}]});
    for (let distance = 12; distance <= 120; distance += 12) {
      await cdp.send("Input.dispatchTouchEvent", {type:"touchMove", touchPoints:[{x, y:y - distance}]});
    }
    await cdp.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
    await expect.poll(() => scrollport.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(card.getByText(warning, {exact:true})).toBeInViewport({ratio:1});
    await expect(cue).toBeHidden();
    const outlet = card.getByText("second.example", {exact:true});
    // The drag may still be coasting, and would carry the line away again.
    await expect(async () => {
      await outlet.scrollIntoViewIfNeeded();
      await expect(outlet).toBeInViewport({ratio:1, timeout:500});
    }).toPass({timeout:10_000});
    const marker = page.locator(".maplibregl-marker");
    await expect(marker).toBeInViewport({ratio:1});
    const cardBox = await card.boundingBox();
    const pinBox = await marker.boundingBox();
    if (!cardBox || !pinBox) throw new Error("Missing story card or marker");
    expect(cardBox.y + cardBox.height <= pinBox.y || pinBox.y + pinBox.height <= cardBox.y).toBe(true);
    await expect(page.getByRole("button", {name:"About this map"})).toBeInViewport({ratio:1});
    const read = page.getByRole("button", {name:"More news", exact:true});
    await read.scrollIntoViewIfNeeded();
    await expect(read).toBeInViewport({ratio:1});
    await card.getByRole("button", {name:"Close map headline"}).tap();
    await expect(card).toBeHidden();
  });
}

test("the phone preview fits the duplicate badge and exposes the drawer action", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the preview is a phone detent");
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.goto("/");
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:15_000});
  const badge = page.getByRole("button", {name:"2 outlets", exact:true}).first();
  const handle = page.getByRole("button", {name: "More news", exact: true});
  await expect(badge).toBeVisible();
  const box = await badge.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("missing preview geometry");
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  await expect(handle).toContainText("More news");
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
  const centre = page.getByLabel("Middle of the ring");
  await expect(centre).toHaveText(/50\.4[34]° N\s+30\.5[12]° E/);
  const opening = await centre.innerText();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 170, y: 310 }] });
  for (const x of [180, 195, 215, 230]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: 310 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: []});
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBeTruthy();
  await expect(centre).not.toHaveText(opening);
  const settled = await centre.innerText();
  await page.reload();
  await expect(globe).toBeVisible({ timeout: 15_000 });
  await expect(centre).toHaveText(settled);
});


test("a dot previews its own headline, opens its source and can be dismissed with the keyboard", async ({page}, info) => {
  await page.goto("/?ll=20,30&z=4");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible({timeout:15_000});
  await expect(page.getByRole("link", {name:"Synthetic city dispatch"})).toBeAttached();
  const box = await globe.boundingBox();
  if (!box) throw new Error("map canvas has no dimensions");
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x,y);
  const card = page.getByRole("complementary", {name:"Placed using GDELT data"});
  await expect(card).toContainText("Synthetic city dispatch");
  await page.mouse.click(x,y);
  await expect(card.getByRole("link", {name:"Synthetic city dispatch"})).toHaveAttribute("href", /^https?:/);
  // A publication can re-wrap an unchanged point shard in a new window. The user’s
  // pinned story remains open until its identity actually leaves the selected window.
  const fixture = new URL("./fixtures/lens-feed/", import.meta.url);
  const original = JSON.parse(readFileSync(new URL("now.json",fixture),"utf8"));
  const nextManifest = original.manifest.replace(/[a-f0-9]{32}/, "e".repeat(32));
  const nextPass = {...JSON.parse(readFileSync(new URL(original.manifest,fixture),"utf8")), seq:original.seq + 1};
  await page.route("**/data/" + nextManifest, route => route.fulfill({json:nextPass}));
  await page.route("**/data/now.json", route => route.fulfill({json:{...original,seq:nextPass.seq,manifest:nextManifest}}));
  const refreshed = page.waitForResponse(response => response.url().endsWith(nextManifest));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refreshed;
  await expect(card.getByRole("link", {name:"Synthetic city dispatch"})).toBeVisible();
  if (info.project.name === "phone") {
    await page.setViewportSize({width:320, height:640});
    await page.setViewportSize({width:640, height:320});
    await expect(card.getByRole("link", {name:"Synthetic city dispatch"})).toBeVisible();
  }
  await card.getByRole("button", {name:"Close map headline"}).focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);
});


test("the compact map caps its canvas resolution, keeping the UI at native device density", async ({page}, info) => {
  test.skip(info.project.name !== "phone", "uses the 3x device pixel profile");
  await page.goto("/?ll=20,30&z=4");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible({timeout:15_000});
  const area = await visibleMap(page);
  const dimensions = await globe.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return {width:canvas.clientWidth, height:canvas.clientHeight, pixels:canvas.height, mapDpr:canvas.width / canvas.clientWidth, screenDpr:devicePixelRatio};
  });
  expect(dimensions.width).toBeCloseTo(area.width, 0);
  expect(dimensions.height).toBeCloseTo(area.height, 0);
  expect(dimensions.pixels / dimensions.height).toBeCloseTo(1.5, 1);
  expect(dimensions.mapDpr).toBeCloseTo(1.5, 1);
  expect(dimensions.screenDpr).toBe(3);
  const mapDpr = () => globe.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return canvas.width / canvas.clientWidth;
  });
  await page.setViewportSize({width:844, height:390});
  // Turning a phone sideways makes it wide, not powerful. It keeps the phone's canvas.
  await expect.poll(() => globe.evaluate(element => element.clientWidth)).toBeGreaterThan(400);
  expect(await mapDpr()).toBeCloseTo(1.5, 1);
  await page.setViewportSize({width:390, height:844});
  await expect.poll(mapDpr).toBeCloseTo(1.5, 1);
});

test("the first paint keeps its timezone globe while the map refines its local opening from published points", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-12-01T00:00:00Z"));
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/now.json", async route => { await gate; await route.continue(); });
  try {
    await page.goto("/");
    await expect(page.locator("#gl-first-paint")).toHaveAttribute("src","/globe/e030.svg");
    const centre = page.getByLabel("Middle of the ring");
    // The Kyiv timezone fixture has an indexed city at 50.435 N, 30.515 E.
    await expect(centre).toHaveText(/50\.4[34]° N\s+30\.5[12]° E/,{timeout:15_000});
    expect(new URL(page.url()).searchParams.has("ll")).toBe(false);
    release();
    await expect(centre).toHaveText("20.00° N 30.00° E");
    await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeAttached();
  } finally { release(); }
});

test("a pinned phone story keeps the zoom controls reachable",async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  await page.goto("/?ll=20,30&z=4");
  await page.getByRole("button",{name:/Show on map/}).first().click();
  const card = await page.getByRole("complementary",{name:"Placed using GDELT data"}).boundingBox();
  const zoom = page.getByRole("button",{name:"Zoom in",exact:true});
  const button = await zoom.boundingBox();
  if (!card || !button) throw new Error("Missing map control or pinned story");
  expect(card.x+card.width <= button.x || card.y+card.height <= button.y || card.y >= button.y+button.height).toBe(true);
  expect(await zoom.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
});
