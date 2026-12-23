// The camera glides, the light holds and nothing blanks (track 1D). Other specs run with reduced
// motion, where every move below is a cut.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { warmPixelsAt } from "./support";

interface Step { centre: string; radius: string; place: string }
type Watched = Window & { __trail: Step[] };

/** Note every camera position the page shows, frame by frame. */
async function watchCamera(page: Page) {
  await page.addInitScript(() => {
    const trail: Step[] = [];
    (window as unknown as Watched).__trail = trail;
    const text = (label: string) => document.querySelector(`[aria-label="${label}"]`)?.textContent ?? "";
    const look = () => {
      const centre = text("Middle of the ring"), radius = text("Reach of the ring");
      const place = document.querySelector("#reader-headlines h1, #reader-headlines h2")?.textContent ?? "";
      const last = trail.at(-1);
      if (centre && (last?.centre !== centre || last.radius !== radius)) trail.push({centre, radius, place});
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
const trail = (page: Page) => page.evaluate(() => (window as unknown as Watched).__trail);
const still = (page: Page) => expect(page.locator('[data-camera="moving"]')).toHaveCount(0, {timeout:20_000});
const km = (text: string) => Number(text.replace(/\D/g, ""));
const address = (page: Page) => new URL(page.url()).searchParams;

async function openMap(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
  await expect(page.getByLabel("Middle of the ring")).not.toBeEmpty();
  await still(page);
}
async function ringCentre(page: Page) {
  const ring = await page.locator("[data-lens-ring]").boundingBox();
  if (!ring) throw new Error("the map has no Lens ring");
  return {x:ring.x + ring.width / 2, y:ring.y + ring.height / 2, radius:ring.width / 2};
}
async function searchTokyo(page: Page) {
  await page.getByRole("button", {name:"Search", exact:true}).click();
  await page.getByRole("searchbox").fill("Tokyo");
  await page.getByRole("button", {name:/Tokyo, Japan/}).click();
}

/** Take the graphics context away, as a browser under pressure does, and give it back. */
async function loseContext(page: Page) {
  await page.locator("canvas.maplibregl-canvas").evaluate(element => {
    const extension = (element as HTMLCanvasElement).getContext("webgl2")?.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("missing context loss extension");
    (window as unknown as {__context: WEBGL_lose_context}).__context = extension;
    extension.loseContext();
  });
  await expect(page.locator('[data-webgl="lost"]')).toHaveCount(1);
}
async function restoreContext(page: Page) {
  await page.evaluate(() => (window as unknown as {__context: WEBGL_lose_context}).__context.restoreContext());
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
}
/** The map and the address name the same place once everything has come to rest. */
async function restsOn(page: Page, latitude: RegExp, radius: string) {
  await still(page);
  await page.waitForTimeout(600); // A late save of an old position would come within this time.
  await still(page);
  expect(address(page).get("ll")).toMatch(latitude);
  const [lat = 0, lng = 0] = (address(page).get("ll") ?? "").split(",").map(Number);
  await expect(page.getByLabel("Middle of the ring")).toHaveText(
    `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? "S" : "N"} ${Math.abs(lng).toFixed(2)}° ${lng < 0 ? "W" : "E"}`);
  await expect(page.getByLabel("Reach of the ring")).toHaveText(radius);
}
/** Open a page whose map cannot draw yet, because its tiles are held back. */
async function openWithoutMap(page: Page, path: string) {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/basemap/**", async route => { await gate; await route.continue(); });
  await page.goto(path);
  await expect(page.locator("#reader-headlines li a").first()).toBeAttached();
  await expect(page.locator('[data-webgl="pending"]')).toHaveCount(1);
  return {
    async release() {
      release();
      await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
      await still(page);
    },
  };
}
/** The globe of the still picture: its middle and its radius on screen. */
async function pictureOf(page: Page) {
  const box = await page.locator("#gl-first-paint").boundingBox();
  if (!box) throw new Error("no still picture");
  return {x:box.x + box.width / 2, y:box.y + box.height / 2, radius:box.width / 2.16};
}
/** The ground an orthographic drawing over 20° N shows `east` radii to the right of its middle. */
function pressed(longitude: number, east: number) {
  const near = Math.sqrt(1 - east ** 2), tilt = 20 * Math.PI / 180, degrees = 180 / Math.PI;
  return {lat:Math.asin(near * Math.sin(tilt)) * degrees, lng:longitude + Math.atan2(east, near * Math.cos(tilt)) * degrees};
}
/** Degrees between the address and some ground. A click counts whole pixels, which is up to half a degree on the picture. */
function offBy(page: Page, ground: {lat: number; lng: number}) {
  const [lat = NaN, lng = NaN] = (address(page).get("ll") ?? "").split(",").map(Number);
  return Math.hypot(lat - ground.lat, lng - ground.lng);
}

test.describe("with motion", () => {
  test.use({contextOptions:{reducedMotion:"no-preference"}});

  test("a flight goes on after the graphics context is lost", async ({page}) => {
    await openMap(page, "/?ll=20,30&r=900");
    await searchTokyo(page);
    await expect(page.locator('[data-camera="moving"]')).toHaveCount(1);
    await loseContext(page);
    // Hidden frames are not paced by the screen, and a slow computer would have to catch up on them.
    // It may need a whole flight for its first frames, so a few frames are soon enough as well.
    const back = page.evaluate(() => new Promise<{flying: boolean; frames: number}>(resolve => {
      const globe = document.querySelector("[data-webgl]") as HTMLElement;
      let frames = 0;
      const count = () => { frames++; requestAnimationFrame(count); };
      requestAnimationFrame(count);
      new MutationObserver(() => {
        if (globe.dataset["webgl"] === "ready") resolve({flying:document.querySelector('[data-camera="moving"]') !== null, frames});
      }).observe(globe, {attributes:true, attributeFilter:["data-webgl"]});
    }));
    await restoreContext(page);
    const {flying, frames} = await back;
    expect(flying || frames <= 20, `the globe is back before the flight ends, or at once (${frames} frames)`).toBe(true);
    await restsOn(page, /^35\./, "within 150 km");
  });

  test("a search while the context is lost in flight replaces that flight", async ({page}) => {
    await openMap(page, "/?ll=-33.87,151.21&r=900");
    await searchTokyo(page);
    await expect(page.locator('[data-camera="moving"]')).toHaveCount(1);
    await loseContext(page);
    await page.goBack();
    await restoreContext(page);
    await restsOn(page, /^-33\./, "within 900 km");
  });

  test("a screen turned in flight leaves the zoom it ends with in the address", async ({page}) => {
    const size = page.viewportSize();
    if (!size) throw new Error("no viewport");
    const turned = {width:size.width, height:Math.round(size.height * (size.width < 500 ? 0.5 : 0.75))};
    const zoom = () => Number(address(page).get("z"));
    await openMap(page, "/?ll=20,30&r=900");
    await searchTokyo(page);
    await expect(page.locator('[data-camera="moving"]')).toHaveCount(1);
    const upright = zoom();
    await page.setViewportSize(turned);
    await restsOn(page, /^35\./, "within 150 km");
    const inFlight = zoom();
    expect(Math.abs(inFlight - upright)).toBeGreaterThan(0.05);
    // The same turn at rest.
    await page.setViewportSize(size);
    await expect.poll(zoom).toBeCloseTo(upright, 2);
    await page.setViewportSize(turned);
    await expect.poll(zoom).toBeCloseTo(inFlight, 2);
  });

  test.describe("the opening", () => {
    test.use({timezoneId:"America/New_York"});
    test("turns from the placeholder's side of the world to the news without changing size", async ({page}) => {
      await watchCamera(page);
      await openMap(page, "/");
      await expect(page.getByLabel("Middle of the ring")).toHaveText("20.00° N 30.00° E");
      await still(page);
      const steps = await trail(page);
      // The placeholder faces 75° W at 20° N, and so does the first frame of the map.
      expect(steps[0]?.centre).toBe("20.00° N 75.00° W");
      expect(new Set(steps.map(step => step.centre)).size).toBeGreaterThan(5);
      const sizes = steps.map(step => km(step.radius)).filter(size => size > 0);
      expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(1.03);
      expect(address(page).has("ll")).toBe(false);
    });

    test("a click on the still globe turns the map to that ground once it is there", async ({page}) => {
      const map = await openWithoutMap(page, "/");
      const globe = await pictureOf(page);
      // Half a radius to the east of the middle. The picture faces 75° W, and the news is at 30° E.
      await page.mouse.click(globe.x + globe.radius / 2, globe.y);
      await map.release();
      await expect.poll(() => offBy(page, pressed(-75, 0.5))).toBeLessThan(0.7);
      await restsOn(page, /^17\./, (await page.getByLabel("Reach of the ring").textContent()) ?? "");
    });
  });

  test("a search glides to the city while its newspaper is already on the way", async ({page}) => {
    await watchCamera(page);
    await openMap(page, "/?ll=20,30&r=900");
    const before = (await trail(page)).length;
    await searchTokyo(page);
    await expect.poll(() => address(page).get("ll")).toMatch(/^35\./);
    await expect(page.getByLabel("Reach of the ring")).toHaveText("within 150 km");
    await still(page);
    const steps = (await trail(page)).slice(before);
    expect(new Set(steps.map(step => step.centre)).size).toBeGreaterThan(5);
    const [latitude, longitude] = (address(page).get("ll") ?? "").split(",").map(Number);
    const landing = `${latitude?.toFixed(2)}° N ${longitude?.toFixed(2)}° E`;
    await expect(page.getByLabel("Middle of the ring")).toHaveText(landing);
    const named = steps.findIndex(step => step.place.includes("Tokyo"));
    expect(named).toBeGreaterThanOrEqual(0);
    expect(named).toBeLessThan(steps.findIndex(step => step.centre === landing));
  });

  test("a touch on the globe stops a flight where it is", async ({page}) => {
    await openMap(page, "/?ll=20,30&r=2500");
    // Touch the globe in the first frame that has moved, however slowly this machine draws.
    await page.getByRole("region", {name:"Interactive globe"}).evaluate(canvas => {
      const centre = () => document.querySelector('[aria-label="Middle of the ring"]')?.textContent;
      const start = centre();
      const look = () => {
        if (centre() === start) requestAnimationFrame(look);
        else canvas.dispatchEvent(new PointerEvent("pointerdown", {bubbles:true}));
      };
      look();
    });
    await searchTokyo(page);
    await expect(page.getByLabel("Middle of the ring")).not.toHaveText("20.00° N 30.00° E");
    await still(page);
    const stopped = (await page.getByLabel("Middle of the ring").textContent()) ?? "";
    expect(stopped).not.toMatch(/139\./);
    await expect.poll(() => address(page).get("ll")).not.toMatch(/^35\.6/);
    await page.waitForTimeout(700);
    await expect(page.getByLabel("Middle of the ring")).toHaveText(stopped);
  });

  test("quick presses of a zoom button or an arrow key add up", async ({page}) => {
    await openMap(page, "/?ll=20,30&z=4");
    const zoom = page.getByRole("button", {name:"Zoom in", exact:true});
    await zoom.click();
    await zoom.click();
    await expect.poll(() => Number(address(page).get("z"))).toBeCloseTo(5.5, 2);
    const globe = page.getByRole("region", {name:"Interactive globe"});
    const longitude = () => Number(address(page).get("ll")?.split(",")[1]);
    const settled = async (from: number) => {
      await expect.poll(longitude).not.toBe(from);
      await still(page);
      return longitude();
    };
    const start = longitude();
    await globe.press("Shift+ArrowRight");
    const one = await settled(start);
    await globe.evaluate(canvas => {
      for (let i = 0; i < 3; i++) canvas.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowRight", shiftKey:true, bubbles:true, cancelable:true}));
    });
    const four = await settled(one);
    expect((four - one) / (one - start)).toBeCloseTo(3, 0);
  });

  test("the globe settles: the ring closes and the lead story's row answers once", async ({page}) => {
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.defineProperty(window, "__answers", {get:() => seen});
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (typeof options === "object" && options.id === "settle-moment") seen.push(this.textContent ?? "");
        return animate.call(this, frames, options);
      };
    });
    const answers = () => page.evaluate(() => (window as unknown as {__answers:string[]}).__answers);
    await openMap(page, "/?ll=20,30&r=1500");
    const ring = page.locator("[data-lens-ring]");
    const line = () => ring.evaluate(element => Number(getComputedStyle(element, "::after").scale.replace("none", "1")));
    await expect.poll(line).toBe(1);
    const box = await ring.boundingBox();
    await expect.poll(answers).toHaveLength(1);
    expect((await answers())[0]).toContain("Synthetic city dispatch");
    // Hold the globe, and the ring stays open until this machine has looked. A zoom is over in a moment,
    // which a slow machine draws in a few frames or in none.
    const {x, y} = await ringCentre(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y);
    await expect.poll(line).toBeGreaterThan(1);
    // The measured circle never changes, only its line.
    expect(await ring.boundingBox()).toEqual(box);
    await page.mouse.up();
    await still(page);
    await expect.poll(line).toBe(1);
    await expect.poll(answers).toHaveLength(2);
    await page.waitForTimeout(1800);
    expect(await answers()).toHaveLength(2);
  });

  test("Back glides to the place it came from", async ({page}) => {
    await watchCamera(page);
    await openMap(page, "/?ll=20,30&r=900");
    await searchTokyo(page);
    await expect(page.getByLabel("Reach of the ring")).toHaveText("within 150 km");
    await still(page);
    const before = (await trail(page)).length;
    await page.goBack();
    await expect(page.getByLabel("Middle of the ring")).toHaveText("20.00° N 30.00° E");
    await still(page);
    expect((await trail(page)).length - before).toBeGreaterThan(5);
    await expect(page.getByLabel("Reach of the ring")).toHaveText("within 900 km");
  });
});

test("the ring's line lies exactly on the circle it counts, at all three sizes", async ({page}, info) => {
  test.skip(info.project.name !== "desktop", "the test sets its own sizes");
  for (const [width, height] of [[390, 844], [1440, 900], [2560, 1080]] as const) {
    await page.setViewportSize({width, height});
    await openMap(page, "/?ll=20,30&r=600");
    const drawn = await page.locator("[data-lens-ring]").evaluate(element => {
      const px = Number.parseFloat;
      const lines = ["::before", "::after"].map(part => getComputedStyle(element, part)).filter(style => px(style.borderTopWidth) > 0);
      const box = getComputedStyle(element);
      return {
        ring: {top:0, left:0, width:px(box.width), height:px(box.height), scale:"none"},
        lines: lines.map(style => {
          const border = style.boxSizing === "border-box" ? 0 : 2 * px(style.borderTopWidth);
          return {top:px(style.top), left:px(style.left), width:px(style.width) + border, height:px(style.height) + border, scale:style.scale};
        }),
      };
    });
    expect(drawn.ring.width).toBeGreaterThan(100);
    expect(drawn.lines, `${width}×${height}`).toEqual([drawn.ring]);
  }
});

test("reduced motion cuts straight to a search result", async ({page}) => {
  await watchCamera(page);
  await openMap(page, "/?ll=20,30&r=900");
  const before = (await trail(page)).length;
  await searchTokyo(page);
  // The trail is noted once a frame, so wait for its last step rather than for the label.
  await expect.poll(async () => (await trail(page)).at(-1)?.radius).toBe("within 150 km");
  expect((await trail(page)).length - before).toBe(1);
});

test("a click on the space around the globe does nothing", async ({page}, info) => {
  await openMap(page, "/?ll=20,30");
  const {x, y, radius} = await ringCentre(page);
  const centre = (await page.getByLabel("Middle of the ring").textContent()) ?? "";
  const before = page.url();
  const space = info.project.name === "phone" ? {x:x - radius * 2.35, y:y + radius * 1.7} : {x:x - radius * 3, y};
  await page.mouse.click(space.x, space.y);
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Middle of the ring")).toHaveText(centre);
  expect(page.url()).toBe(before);
  // The same click on the globe still goes there.
  await page.mouse.click(x - radius, y);
  await expect(page.getByLabel("Middle of the ring")).not.toHaveText(centre);
});

test("a held arrow key stays under Safari's limit on address updates", async ({page}) => {
  await openMap(page, "/?ll=20,30");
  await page.getByRole("region", {name:"Interactive globe"}).focus();
  const writes = await page.evaluate(async () => {
    const replace = history.replaceState.bind(history);
    let count = 0;
    history.replaceState = (...args) => { count++; replace(...args); };
    const canvas = document.activeElement;
    const start = performance.now();
    // Three seconds of key repeat. Safari allows 100 updates in ten.
    for (let i = 0; performance.now() - start < 3000; i++) {
      canvas?.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowRight", repeat:i > 0, bubbles:true, cancelable:true}));
      await new Promise(resolve => setTimeout(resolve, 33));
    }
    await new Promise(resolve => setTimeout(resolve, 400));
    return {count, seconds:(performance.now() - start) / 1000};
  });
  expect(writes.count).toBeGreaterThan(0);
  expect(writes.count / writes.seconds).toBeLessThan(5);
  // The last position is saved, not lost to the limit.
  const longitude = Number(address(page).get("ll")?.split(",")[1]);
  await expect(page.getByLabel("Middle of the ring")).toContainText(`${Math.abs(longitude).toFixed(2)}° ${longitude < 0 ? "W" : "E"}`);
});

test("a search made while the graphics context is lost is kept", async ({page}) => {
  await openMap(page, "/?ll=20,30&r=900");
  await loseContext(page);
  await searchTokyo(page);
  await restoreContext(page);
  await restsOn(page, /^35\./, "within 150 km");
});

test("Back while the graphics context is lost is kept", async ({page}) => {
  await openMap(page, "/?ll=20,30&r=900");
  await searchTokyo(page);
  await expect(page.getByLabel("Reach of the ring")).toHaveText("within 150 km");
  await loseContext(page);
  await page.goBack();
  await restoreContext(page);
  await restsOn(page, /^20,30$/, "within 900 km");
});

test("a click before the map is ready counts once it is", async ({page}) => {
  // The map opens close by, over the same ground. The picture still shows the whole globe.
  const map = await openWithoutMap(page, "/?ll=20,30&r=600");
  const globe = await pictureOf(page);
  await page.mouse.click(globe.x + globe.radius / 4, globe.y);
  await map.release();
  await expect.poll(() => offBy(page, pressed(30, 0.25))).toBeLessThan(0.7);
  await restsOn(page, /^19\./, "within 600 km");
});

test("a click before the map is ready is dropped when the reader has gone elsewhere since", async ({page}) => {
  const map = await openWithoutMap(page, "/?ll=20,30&r=900");
  const globe = await pictureOf(page);
  await page.mouse.click(globe.x + globe.radius / 4, globe.y);
  await searchTokyo(page);
  await map.release();
  await restsOn(page, /^35\./, "within 150 km");
});

test("a click before the map is ready is dropped by Back", async ({page}) => {
  const map = await openWithoutMap(page, "/?ll=20,30&r=900");
  await searchTokyo(page);
  const globe = await pictureOf(page);
  await page.mouse.click(globe.x + globe.radius / 4, globe.y);
  await page.goBack();
  await map.release();
  await restsOn(page, /^20,30$/, "within 900 km");
});

test("the map and its lights come back with the graphics context", async ({page}) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await openMap(page, "/");
  const {x, y} = await ringCentre(page);
  await expect.poll(() => warmPixelsAt(page, x, y)).toBeGreaterThan(2);
  await page.locator("canvas.maplibregl-canvas").evaluate(element => {
    const extension = (element as HTMLCanvasElement).getContext("webgl2")?.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("missing context loss extension");
    (window as unknown as {__context: WEBGL_lose_context}).__context = extension;
    extension.loseContext();
  });
  await expect(page.locator("#gl-first-paint")).toHaveCSS("opacity", "1");
  await page.evaluate(() => (window as unknown as {__context: WEBGL_lose_context}).__context.restoreContext());
  await expect(page.getByRole("region", {name:"Interactive globe"})).toBeVisible({timeout:20_000});
  await expect.poll(() => warmPixelsAt(page, x, y)).toBeGreaterThan(2);
  await expect(page.getByText("Fixture region, Fixture country")).toBeVisible();
  await page.getByRole("button", {name:"Zoom in", exact:true}).click();
  await expect.poll(() => address(page).has("ll")).toBe(true);
  expect(errors).toEqual([]);
});

test("the phone's hint waits for the first turn, clear of the readout", async ({page}, info) => {
  test.skip(info.project.name !== "phone", "the readout and the hint share a column on phones");
  await openMap(page, "/");
  const hint = page.getByText("Turn the globe.", {exact:false});
  await expect(page.locator("[data-lens-readout]")).toContainText("report");
  await expect(hint).toBeVisible();
  const readout = await page.locator("[data-lens-readout]").boundingBox(), box = await hint.boundingBox();
  if (!readout || !box) throw new Error("missing readout or hint");
  expect(box.y).toBeGreaterThanOrEqual(readout.y + readout.height);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x:170, y:310}]});
  for (const x of [180, 200, 230]) await cdp.send("Input.dispatchTouchEvent", {type:"touchMove", touchPoints:[{x, y:310}]});
  await cdp.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  await expect(hint).toBeHidden();
});

test("the logo returns to the first view, language and hour", async ({page}) => {
  await openMap(page, "/");
  await expect(page.getByLabel("Middle of the ring")).toHaveText("20.00° N 30.00° E");
  await openMap(page, "/?ll=-10,60&r=700&lang=fr&at=2026-11-29T20&span=6");
  const language = page.getByRole("combobox", {name:"Source language"});
  await expect(language).toHaveValue("fr");
  await page.getByRole("link", {name:/GlobaLens/}).first().click();
  await expect(page.getByLabel("Middle of the ring")).toHaveText("20.00° N 30.00° E");
  await expect(language).not.toHaveValue("fr");
  expect(new URL(page.url()).search).toBe("");
  await expect(page.getByRole("button", {name:/Clear replay and return/})).toHaveCount(0);
  await expect(page.getByRole("link", {name:"Synthetic city dispatch"})).toBeAttached();
  await page.goBack();
  await expect(page.getByLabel("Middle of the ring")).toHaveText("10.00° S 60.00° E");
  await expect(language).toHaveValue("fr");
});

test("replay keeps each hour's lights and headlines until the next hour is ready", async ({page}) => {
  const root = new URL("./fixtures/lens-feed/", import.meta.url);
  const read = (name: string) => JSON.parse(readFileSync(new URL(name, root), "utf8"));
  const pointer = read("now.json"), manifest = read(pointer.manifest);
  await page.clock.setFixedTime(new Date("2026-11-30T09:10:00Z"));
  const unit = manifest.open[0];
  // Two hours with the same story in different files, so the second one has to be fetched.
  const later = {...unit, stamp:"2026-11-30T07:00:00Z",
    points:{...unit.points, key:unit.points.key.replace(/[a-f0-9]{32}/, "d".repeat(32))}};
  expect(later.points.key).not.toBe(unit.points.key);
  manifest.open = [{...unit, stamp:"2026-11-30T06:00:00Z"}, later];
  pointer.streams.english = {stamp:later.stamp, listed_at:later.stamp};
  manifest.written_at = pointer.written_at = later.stamp;
  const body = JSON.stringify(manifest);
  pointer.manifest = "live/dt=2026-11-30/manifest/" + createHash("sha256").update(body).digest("hex").slice(0, 32) + ".json";
  await page.route("**/data/" + pointer.manifest, route => route.fulfill({contentType:"application/json", body}));
  await page.route("**/data/now.json", route => route.fulfill({json:pointer}));
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let asked = false;
  await page.route("**/data/" + later.points.key, async route => {
    asked = true;
    await gate;
    await route.fulfill({contentType:"application/octet-stream", body:readFileSync(new URL(unit.points.key, root))});
  });
  await openMap(page, "/?ll=20,30&at=2026-11-30T06&span=1");
  const story = page.getByRole("link", {name:"Synthetic city dispatch"});
  await expect(story).toBeAttached();
  const {x, y} = await ringCentre(page);
  await expect.poll(() => warmPixelsAt(page, x, y)).toBeGreaterThan(2);
  await page.evaluate(() => {
    let empty = 0;
    new MutationObserver(() => { if (!document.querySelector("#reader-headlines li a")) empty++; })
      .observe(document.body, {childList:true, subtree:true});
    Object.defineProperty(window, "__empty", {get:() => empty});
  });
  await page.getByRole("button", {name:"Timeline", exact:true}).click();
  await page.getByRole("button", {name:"Next hour", exact:true}).click();
  await expect(page).toHaveURL(/at=2026-11-30T07/);
  await expect.poll(() => asked).toBe(true);
  await page.waitForTimeout(400);
  const ring = await ringCentre(page);
  expect(await warmPixelsAt(page, ring.x, ring.y)).toBeGreaterThan(2);
  await expect(story).toBeAttached();
  release();
  await page.waitForTimeout(1200);
  expect(await warmPixelsAt(page, ring.x, ring.y)).toBeGreaterThan(2);
  await expect(story).toBeAttached();
  expect(await page.evaluate(() => (window as unknown as {__empty:number}).__empty)).toBe(0);
});

test("replay keeps the last hour's headlines while the next hour needs a second read", async ({page}) => {
  const root = new URL("./fixtures/lens-feed/", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, root));
  const pointer = JSON.parse(read("now.json").toString()), manifest = JSON.parse(read(pointer.manifest).toString());
  await page.clock.setFixedTime(new Date("2026-11-30T09:10:00Z"));
  const unit = manifest.open[0], title = unit.titles.cells["31"], stamp = "2026-11-30T07:00:00Z";
  const hourly = (fill: string, ending: string) => `live/dt=2026-11-30/hour/${fill.repeat(32)}.${ending}`;
  // An index that fills the first read to within a few bytes, so the headlines come with the second one.
  const index = JSON.stringify({v:1, cells:{"31":{...title, key:hourly("b", "arrow")}}, country:null}).padEnd(249_995, " ");
  const hours = JSON.stringify({v:1, cut:stamp, hours:[{hour:stamp, stamps:{english:[stamp]},
    points:{...unit.points, key:hourly("a", "arrow")}, titles:{key:hourly("c", "json"), bytes:index.length, rows:0}}]});
  const name = (body: string) => "live/dt=2026-11-30/manifest/" + createHash("sha256").update(body).digest("hex").slice(0, 32) + ".json";
  const body = JSON.stringify({...manifest, hour:name(hours), open:[{...unit, stamp:"2026-11-30T06:00:00Z"}], written_at:stamp});
  const serve = (key: string, contentType: string, content: string | Buffer) =>
    page.route("**/data/" + key, route => route.fulfill({contentType, body:content}));
  await serve(name(body), "application/json", body);
  await serve(name(hours), "application/json", hours);
  await serve("now.json", "application/json", JSON.stringify({...pointer, manifest:name(body), written_at:stamp, streams:{...pointer.streams, english:{stamp, listed_at:stamp}}}));
  await serve(hourly("a", "arrow"), "application/octet-stream", read(unit.points.key));
  await serve(hourly("c", "json"), "application/json", index);
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ranges: string[] = [];
  await page.route("**/data/" + hourly("b", "arrow"), async route => {
    const range = route.request().headers()["range"] ?? "";
    ranges.push(range);
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? [];
    if (Number(from) > 0) await gate;
    const all = read(title.key);
    await route.fulfill({status:206, contentType:"application/octet-stream", body:all.subarray(Number(from), Number(to) + 1),
      headers:{"Content-Range":`bytes ${from}-${to}/${all.length}`}});
  });
  await openMap(page, "/?ll=20,30&at=2026-11-30T06&span=1");
  const story = page.getByRole("link", {name:"Synthetic city dispatch"});
  await expect(story).toBeAttached();
  await page.evaluate(() => {
    let empty = 0;
    new MutationObserver(() => { if (!document.querySelector("#reader-headlines li a")) empty++; })
      .observe(document.body, {childList:true, subtree:true});
    Object.defineProperty(window, "__empty", {get:() => empty});
  });
  await page.getByRole("button", {name:"Timeline", exact:true}).click();
  await page.getByRole("button", {name:"Next hour", exact:true}).click();
  await expect(page).toHaveURL(/at=2026-11-30T07/);
  await expect.poll(() => ranges.length).toBe(2);
  await expect(story).toBeAttached();
  release();
  await expect(page.locator('#reader-headlines [aria-busy="true"]')).toHaveCount(0);
  await expect(story).toBeAttached();
  expect(await page.evaluate(() => (window as unknown as {__empty:number}).__empty)).toBe(0);
});
