import { expect, test, type Locator } from "@playwright/test";
import { serveEmptyDetailTiles } from "./support";

// Visibility alone accepts elements under a fixed header or outside a clipped viewport.
async function reachable(control: Locator) {
  return control.evaluate(el => {
    const rect = el.getClientRects()[0];
    if (!rect || rect.left < 0 || rect.right > document.documentElement.clientWidth ||
        rect.top < 0 || rect.bottom > window.innerHeight) return false;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return el.contains(hit);
  });
}

for (const [width, height] of [[390, 844], [320, 568]] as const) {
  test(`the opening reader can go straight from the whole globe to headlines at ${width}px`, async ({page}, info) => {
    test.skip(info.project.name !== "phone", "the drawer uses the phone layout");
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto("/?ll=20,30");
    const app = page.locator("[data-detent]");
    const map = page.getByRole("region",{name:"Interactive globe"});
    const read = page.getByRole("button",{name:"Read headlines"});
    const halfPage = page.getByRole("button",{name:"Half page · Show more of the list",exact:true});
    const fullPage = page.getByRole("button",{name:"Full page · Show more of the list",exact:true});
    const collapse = page.getByRole("button",{name:"Show less of the list"});
    await expect(map).toBeVisible();
    await expect(page.getByLabel("Lens radius")).toHaveText("≈ 3,000 km");
    await expect.poll(() => reachable(read)).toBe(true);
    await expect(halfPage).toHaveText("Half page ↑");
    if (width === 320) await read.press("Enter");
    else await read.tap();
    await expect(app).toHaveAttribute("data-detent","full");
    await expect(collapse).toBeFocused();
    await expect(map).toBeHidden();
    const drawer = page.getByRole("complementary", {name: "In the Lens"});
    await expect.poll(() => drawer.evaluate(el => {
      const masthead = document.querySelector("#data-clock-summary")?.closest("header")?.getBoundingClientRect();
      const paper = el.getBoundingClientRect();
      return masthead ? Math.max(Math.abs(paper.top - masthead.bottom), Math.abs(paper.bottom - innerHeight)) : Infinity;
    })).toBeLessThan(1);
    await expect.poll(() => reachable(page.getByRole("link",{name:"Synthetic city dispatch"}))).toBe(true);
    await collapse.press("Enter");
    await expect(app).toHaveAttribute("data-detent","peek");
    await halfPage.press("Enter");
    await expect(app).toHaveAttribute("data-detent","half");
    await expect(fullPage).toHaveText("Full page ↑");
    await expect(fullPage).toBeFocused();
    await expect(map).toBeVisible();
    await expect(page.getByLabel("Lens radius")).toHaveText("≈ 3,000 km");
  });

  test(`the full reader keeps filters, credits and keyboard controls usable at ${width}px`, async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "the drawer uses the phone layout");
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    // Exercise both attribution sets without contacting a tile provider.
    await serveEmptyDetailTiles(page);
    const highZoom = width === 320;
    await page.goto("/?ll=20,30&lang=ar&z=" + (highZoom ? 8 : 2));
    const map = page.getByRole("region", { name: "Interactive globe" });
    const key = page.locator("summary").filter({ hasText: "Map key" });
    const clock = page.locator("#data-clock-summary");
    const expand = page.getByRole("button", { name: "Show more of the list" });
    const collapse = page.getByRole("button", { name: "Show less of the list" });
    const panel = page.getByRole("complementary", { name: "In the Lens" });
    await expect(map).toBeVisible();
    const position = await page.getByLabel("Lens centre").textContent();
    const selected = page.getByRole("combobox", { name: "Source language" });
    await expect(selected).toHaveValue("ar");
    const box = await clock.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    await expand.press("Enter");
    await expect(page.locator('[data-detent="half"]')).toHaveCount(1);
    await expand.press("Space");
    await expect(collapse).toBeFocused();
    await expect.poll(() => reachable(collapse)).toBe(true);
    await expect(map).toBeHidden();
    await expect(key).toBeHidden();
    await expect.poll(() => page.locator("canvas.maplibregl-canvas").evaluate(canvas => {
      const ring = document.querySelector("[data-lens-ring]");
      return ring !== null && canvas.clientHeight + 1 >= ring.getBoundingClientRect().height;
    })).toBe(true);
    await page.locator("canvas[tabindex]").evaluate(el => el.focus());
    await expect(collapse).toBeFocused();
    await expect(page.getByRole("combobox", { name: "Source language" })).toHaveCount(1);
    await expect(selected).toHaveValue("ar");
    const all = selected;
    await all.selectOption("");
    const article = page.getByRole("link", { name: "Synthetic city dispatch" });
    await expect(article).toBeVisible();
    await expect.poll(() => reachable(article)).toBe(true);
    const mapCredits = highZoom ? ["OpenFreeMap", "© OpenMapTiles"] : ["Protomaps"];
    for (const name of ["GDELT", "Natural Earth", ...mapCredits, "© OpenStreetMap contributors", "Sources"]) {
      const link = page.getByRole("link", { name, exact: true });
      await expect.poll(() => reachable(link), {message: name}).toBe(true);
    }
    const picker = page.getByRole("combobox", { name: "Source language" });
    await picker.focus();
    await expect.poll(() => reachable(picker)).toBe(true);
    await picker.selectOption("uk");
    await expect(picker).toHaveValue("uk");
    // Follow a full tab cycle, including the browser chrome between the last and first controls.
    await collapse.focus();
    let reachedCredits = false;
    for (let step = 0; step < 45; step++) {
      await page.keyboard.press("Tab");
      const focus = page.locator(":focus");
      if (!await focus.count()) continue;
      if (await collapse.evaluate(el => el === document.activeElement)) break;
      if (await focus.evaluate(el => el.matches('a[href="/attributions"]'))) reachedCredits = true;
      await expect.poll(() => reachable(focus)).toBe(true);
    }
    expect(reachedCredits).toBe(true);
    await expect(collapse).toBeFocused();
    await collapse.press("Enter");
    await expect(expand).toBeFocused();
    await expect(panel).toBeVisible();
    await expect(map).toBeVisible();
    await expect(key).toBeVisible();
    await expect(page.getByLabel("Lens centre")).toHaveText(position ?? "");
    await expect(picker).toHaveValue("uk");
    await all.selectOption("");
    await expect.poll(() => reachable(article)).toBe(true);
  });
}

for (const closeWith of ["button", "Escape"] as const) {
  test(`closing a newspaper map pin with ${closeWith} returns to the same story`, async ({page}, info) => {
    test.skip(info.project.name !== "phone", "the drawer uses the phone layout");
    await page.setViewportSize(closeWith === "button" ? {width:390, height:844} : {width:320, height:568});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    const pointer = new URL("./fixtures/reader-scripts/now.json", import.meta.url);
    await page.route("**/data/now.json", route => route.fulfill({path:pointer.pathname}));
    const centered = closeWith === "button";
    await page.goto(centered ? "/?ll=20,30&drawer=full" : "/?ll=17.9,29&r=350&drawer=full");
    // A shared reading view also fills the viewport directly on reload.
    await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent", "full");
    await page.reload();
    await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent", "full");
    const centre = page.getByLabel("Lens centre");
    const sheet = page.getByRole("complementary", {name:"In the Lens"});
    const body = sheet.getByRole("group", {name:"In the Lens", exact:true});
    // The English original now leads. Exercise scroll restoration on a lower row.
    const source = centered ? "desk-1.example" : "desk-2.example";
    const href = "https://" + source + (centered ? "/local/1" : "/local/2");
    const article = sheet.locator(`a[href="${href}"]`);
    const title = await article.innerText();
    const story = article.locator("..");
    const show = story.getByRole("button", {name:/Show on map/});
    await show.scrollIntoViewIfNeeded();
    const scroll = () => body.evaluate(el => el.scrollTop + (el.parentElement?.scrollTop ?? 0));
    const position = await scroll();
    if (!centered) expect(position).toBeGreaterThan(0);

    await show.tap();
    const pin = page.getByRole("complementary", {name:"Place tagged by GDELT"});
    const original = pin.getByRole("link", {name:title});
    await expect(pin.getByText("The report may only mention this place.")).toBeVisible();
    await expect(original).toHaveAttribute("href", href);
    await expect.poll(() => pin.evaluate((card, centered) => {
      const marker = document.querySelector(".maplibregl-marker")?.getBoundingClientRect();
      const ring = document.querySelector("[data-lens-ring]")?.getBoundingClientRect();
      if (!marker || !ring) return false;
      const {top, bottom} = card.getBoundingClientRect();
      const x = marker.x + marker.width / 2, y = marker.y + marker.height / 2;
      const offset = Math.hypot(x - (ring.x + ring.width / 2), y - (ring.y + ring.height / 2));
      return offset <= ring.width / 2 && (centered ? offset < 2 : offset > 15) &&
        (centered ? bottom < marker.top - 5 : top > marker.bottom + 5) &&
        (document.elementFromPoint(x,y)?.matches("canvas.maplibregl-canvas") ?? false);
    }, centered)).toBe(true);
    const close = pin.getByRole("button", {name:/Close/});
    await expect(close).toBeFocused();
    await original.scrollIntoViewIfNeeded();
    await expect.poll(() => reachable(original)).toBe(true);
    const outlet = pin.getByText(source,{exact:true});
    await outlet.scrollIntoViewIfNeeded();
    await expect.poll(() => reachable(outlet)).toBe(true);
    await expect.poll(() => reachable(close)).toBe(true);
    if (closeWith === "button") await close.tap();
    else {
      await expect(close).toBeFocused();
      await page.keyboard.press("Escape");
    }
    await expect(pin).toBeHidden();
    await expect(sheet.getByRole("button", {name:"Show less of the list"})).toBeVisible();
    await expect(show).toBeFocused();
    await expect.poll(() => reachable(show)).toBe(true);
    await expect.poll(scroll).toBe(position);
    // Reopening the map from the restored row keeps the original Lens.
    await show.tap();
    await expect(centre).toHaveText(centered ? /20\.00° N\s+30\.00° E/ : /17\.90° N\s+29\.00° E/);
  });
}

test("a touch swipe on the drawer grip moves one step in either direction", async ({page}, info) => {
  test.skip(info.project.name !== "phone", "this gesture uses a touch viewport");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/?ll=20,30");
  const app = page.locator("[data-detent]");
  const session = await page.context().newCDPSession(page);
  const grip = page.getByRole("button", {name:/Show (more|less) of the list/});
  const swipe = async (direction: number) => {
    const bounds = await grip.boundingBox();
    if (!bounds) throw new Error("missing drawer handle");
    const x = bounds.x + bounds.width / 2, y = bounds.y + 5;
    await session.send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[{x,y}]});
    for (const dy of [12, 30, 60, 100]) {
      await session.send("Input.dispatchTouchEvent", {type:"touchMove",touchPoints:[{x,y:y + direction * dy}]});
    }
    await session.send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
  };
  await expect(app).toHaveAttribute("data-detent","peek");
  for (const [direction, detent] of [[-1,"half"],[-1,"full"],[1,"half"],[1,"peek"]] as const) {
    await swipe(direction);
    await expect(app).toHaveAttribute("data-detent",detent);
  }
  await grip.tap();
  await expect(app).toHaveAttribute("data-detent","half");
});

test("a tap on the grip soon after a flick still moves the drawer", async ({page}, info) => {
  test.skip(info.project.name !== "phone", "this gesture uses a touch viewport");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/?ll=20,30&drawer=half");
  const app = page.locator("[data-detent]");
  const grip = page.getByRole("button", {name:/Show (more|less) of the list/});
  await expect(app).toHaveAttribute("data-detent","half");
  await expect(page.locator("[data-webgl]")).toHaveAttribute("data-webgl","ready");
  await page.evaluate(() => {
    const claimed: boolean[] = [];
    Object.assign(window,{__claimed:claimed});
    window.addEventListener("touchmove", event => claimed.push(event.defaultPrevented), {passive:true});
  });
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", timestamp: number, at?: {x:number; y:number}) =>
    session.send("Input.dispatchTouchEvent", {type, timestamp, touchPoints:at ? [at] : []});
  const bounds = await grip.boundingBox();
  if (!bounds) throw new Error("missing drawer handle");
  const x = bounds.x + bounds.width / 2, y = bounds.y + 5;
  // Dated by hand, so that a slow machine still sends a fast flick: 120 px in 60 ms, lifted while moving.
  const start = Date.now() / 1000;
  await touch("touchStart", start, {x,y});
  for (let step = 1; step <= 6; step++) await touch("touchMove", start + step / 100, {x, y:y + step * 20});
  await touch("touchEnd", start + .065);
  await expect(app).toHaveAttribute("data-detent","peek");
  // Whether the unclaimed drag costs the next tap depends on timing, so the claim is checked as well.
  expect(await page.evaluate(() => (window as unknown as {__claimed:boolean[]}).__claimed[0])).toBe(true);
  // Chrome keeps a fling going for a second or two, unseen here, and spends the next tap on stopping it.
  // Sent directly: `tap()` first waits for the grip to hold still, which can outlast the fling.
  const moved = await grip.boundingBox();
  if (!moved) throw new Error("missing drawer handle");
  await session.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x, y:moved.y + moved.height / 2}]});
  await session.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  await expect(app).toHaveAttribute("data-detent","half");
});

test("while headlines load, the phone panel keeps its margins and its controls apart", async ({page}, info) => {
  test.skip(info.project.name !== "phone", "the drawer uses the phone layout");
  // The hour's points never arrive, so the panel stays as a slow connection shows it.
  await page.route("**/data/**/*.arrow", () => {});
  await page.goto("/?ll=20,30");
  const panel = page.getByRole("complementary",{name:"In the Lens"});
  const next = page.getByRole("button",{name:"Half page · Show more of the list",exact:true}).getByText("Half page ↑");
  const language = panel.getByRole("combobox",{name:"Source language"});
  const [above, below] = [await next.boundingBox(), await language.boundingBox()];
  if (!above || !below) throw new Error("The panel's controls are missing");
  expect(above.y + above.height).toBeLessThanOrEqual(below.y);
  await page.getByRole("button",{name:"Read headlines"}).tap();
  const loading = panel.getByText("Finding nearby stories…");
  await expect(loading).toBeVisible();
  expect(await loading.evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getBoundingClientRect().left;
  })).toBeGreaterThanOrEqual(14);
});

test("the arrow of a headline shares a line with its source on a phone", async ({page}, info) => {
  test.skip(info.project.name !== "phone", "the narrow row is the phone layout");
  await page.goto("/?ll=20,30&drawer=full");
  const rows = page.getByRole("region",{name:"Headlines in the Lens"}).locator("li:has(> a)");
  await expect(rows.first()).toBeVisible();
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({width,height:844});
    expect(await rows.evaluateAll(items => items.filter(item => {
      const arrow = [...item.querySelectorAll("span[aria-hidden]")].find(el => el.textContent.trim() === "↗");
      const box = arrow?.getBoundingClientRect(), middle = box ? box.top + box.height / 2 : 0;
      return !box || ![...arrow?.parentElement?.children ?? []].some(other => {
        const own = other.getBoundingClientRect();
        return other !== arrow && own.top < middle && own.bottom > middle && own.right <= box.left + 1;
      });
    }).length),`rows with a lone arrow at ${width}px`).toBe(0);
  }
});
