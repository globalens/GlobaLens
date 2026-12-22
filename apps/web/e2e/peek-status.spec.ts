import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";

const pointer = JSON.parse(readFileSync(new URL("./fixtures/lens-feed/now.json", import.meta.url), "utf8"));
const current = "2026-11-30T03:00:00Z";
const englishLate = "2026-11-30T00:00:00Z";
const translatedLate = "2026-11-30T00:15:00Z";
const stamp = (value: string) => ({stamp: value, listed_at: value});

const cases = [
  {name: "fresh", english: current, translated: current, label: null},
  {name: "English stale", english: englishLate, translated: current, label: "English news delayed"},
  {name: "translated stale", english: current, translated: translatedLate, label: "Other languages delayed"},
  {name: "both stale", english: englishLate, translated: translatedLate, label: "News delayed"},
  {name: "publisher paused", english: englishLate, translated: translatedLate, label: "Updates paused"},
  {name: "refresh failed with cached rows", english: current, translated: current, label: "Update failed"},
  {name: "coverage refresh failed with cached rows", english: current, translated: current, label: "Map update failed"},
] as const;

for (const scenario of cases) {
  test(`the phone peek keeps its first original tappable when ${scenario.name}`, async ({page, context, isMobile}) => {
    test.skip(!isMobile, "the peek is a phone detent");
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.clock.setFixedTime(new Date("2026-11-30T03:03:00Z"));
    let fail = false;
    const doc = {...pointer, written_at: scenario.name === "publisher paused" ? translatedLate : current,
      streams: {english: stamp(scenario.english), translated: stamp(scenario.translated)}};
    let next = false, shardFailure = false;
    let manifestKey: string, shardKey: string;
    if (scenario.name === "coverage refresh failed with cached rows") {
      const fixtures = new URL("./fixtures/lens-feed/", import.meta.url);
      const goldens = new URL("../../../packages/lens/tests/fixtures/", import.meta.url);
      const bytes = readFileSync(new URL("empty.arrow", goldens));
      const ref = JSON.parse(readFileSync(new URL("point-shards.json", goldens), "utf8")).empty.ref;
      const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex").slice(0, 32);
      shardKey = `live/dt=2026-11-30/shards/${digest(bytes)}.arrow`;
      const manifest = JSON.parse(readFileSync(new URL(pointer.manifest, fixtures), "utf8"));
      manifest.open.push({points: {...ref, key: shardKey}, stamp: translatedLate,
        streams: ["translated"], titles: {cells: {}, country: null}});
      const body = JSON.stringify({...manifest, seq: 2, written_at: current});
      manifestKey = `live/dt=2026-11-30/manifest/${digest(body)}.json`;
      await page.route("**/data/" + manifestKey, route => route.fulfill({body, contentType: "application/json"}));
      await page.route("**/data/" + shardKey, route => shardFailure ? route.fulfill({status: 503})
        : route.fulfill({body: bytes, contentType: "application/octet-stream"}));
    }
    await page.route("**/data/now.json", route => fail ? route.fulfill({status: 503})
      : route.fulfill({json: next ? {...doc, seq: 2, manifest: manifestKey} : doc}));
    await page.goto("/?ll=20,30&z=2");
    const original = page.getByRole("link", {name: "Synthetic city dispatch"});
    await expect(original).toBeAttached({timeout: 15_000});
    if (scenario.name === "refresh failed with cached rows") {
      fail = true;
      const response = page.waitForResponse(res => res.url().endsWith("/data/now.json") && res.status() === 503);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await response;
      await expect(page.locator("header details > summary")).toContainText("Loaded earlier");
    }
    if (scenario.name === "coverage refresh failed with cached rows") {
      next = true;
      shardFailure = true;
      const response = page.waitForResponse(res => res.url().endsWith(shardKey) && res.status() === 503);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await response;
      await expect(page.getByText("Couldn’t update the news. Showing what was loaded before.")).toBeAttached();
    }
    const drawer = page.getByRole("complementary", {name: "News from this area"});
    expect(await drawer.evaluate(el => el.getBoundingClientRect().height)).toBeCloseTo(Math.round(844 * 0.31 / 2) * 2, 0);
    // Locator.tap scrolls its target into view. Check the visible text and the 32px
    // pointer target first, then use screen coordinates as a reader would.
    const target = await original.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect(), x = text.left + text.width / 2, y = text.top + text.height / 2;
      let hitHeight = 0, widest = 0;
      for (let pixel = Math.floor(y) - 25; pixel <= Math.ceil(y) + 25; pixel++) {
        hitHeight = el.contains(document.elementFromPoint(x, pixel)) ? hitHeight + 1 : 0;
        widest = Math.max(widest, hitHeight);
      }
      return {x, y, visible: text.top >= 0 && text.bottom <= innerHeight && el.contains(document.elementFromPoint(x, y)),
        hitHeight: widest};
    });
    expect(target.visible).toBe(true);
    expect(target.hitHeight).toBeGreaterThanOrEqual(32);
    if (scenario.label) {
      const clock = page.locator("header details");
      await expect(clock.locator("summary")).toHaveAccessibleName(new RegExp(scenario.label));
      await expect(page.getByRole("status").filter({hasText: scenario.label})).toHaveCount(1);
      await clock.locator("summary").tap();
      if (scenario.name.includes("stale")) {
        if (scenario.english !== current) await expect(clock.getByText(/English articles since 00:00 UTC/)).toBeVisible();
        if (scenario.translated !== current) await expect(clock.getByText(/translated articles since 00:15 UTC/)).toBeVisible();
      } else if (scenario.name === "publisher paused") {
        await expect(clock.getByText(/updates are paused/i)).toBeVisible();
      } else {
        fail = false;
        shardFailure = false;
        const retry = scenario.name.startsWith("coverage") ? "Try again" : "Retry";
        await clock.getByRole("button", {name: retry, exact: true}).tap();
        await expect(clock.locator("summary")).not.toContainText(scenario.label);
        await expect(clock.locator("summary")).toBeFocused();
      }
      if (scenario.name === "both stale") {
        await clock.locator("summary").focus();
        await page.keyboard.press("Tab");
        await expect(clock.getByRole("region")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(clock.locator("summary")).toBeFocused();
        await expect(clock).not.toHaveAttribute("open");
      } else {
        await clock.locator("summary").tap();
      }
    }
    let opened = false;
    await context.route("https://*.example/example/*", route => {opened = true; return route.abort();});
    await page.touchscreen.tap(target.x, target.y);
    await expect.poll(() => opened).toBe(true);
    await expect(page.locator("[data-detent=peek]")).toBeVisible();
    if (scenario.name === "publisher paused") {
      const copies = drawer.getByRole("button", {name: "2 outlets", exact: true});
      const point = await copies.evaluate(el => {
        const rect = el.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        return {x, y, owns: el.contains(document.elementFromPoint(x, y))};
      });
      expect(point.owns).toBe(true);
      await page.touchscreen.tap(point.x, point.y);
      await expect(page.locator("[data-detent=half]")).toBeVisible();
      await expect(drawer.getByRole("term")).toHaveCount(2);
    }
  });
}

test("an archive identifies its edition while its first points are loading", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.clock.setFixedTime(new Date("2026-12-03T16:30:00Z"));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/shards/*.arrow", async route => { await hold; await route.continue(); });
  try {
    await page.goto("/?ll=20,30");
    const clock = page.locator("#data-clock-summary");
    await expect(clock.getByText("Archive",{exact:false})).toBeVisible();
    await expect(clock).toHaveAccessibleName(/Updates paused/);
    const paper = page.getByRole("complementary",{name:"News from this area"});
    await expect(paper.getByText(/updates are paused/i)).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});

test("a restored archive fits its masthead and first headline in the phone peek", async ({page, context, isMobile}) => {
  test.skip(!isMobile, "the peek is a phone detent");
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.clock.setFixedTime(new Date("2026-12-03T16:30:00Z"));
  await page.goto("/?ll=20,30&z=2&lang=en&q=dispatch&at=2026-11-30T00&span=6");

  const clock = page.locator("#data-clock-summary");
  const nav = page.getByRole("navigation", {name: "Explore the news"});
  const drawer = page.getByRole("complementary", {name: "News from this area"});
  const topic = drawer.getByRole("button", {name: "Clear topic"});
  const replay = drawer.getByRole("button", {name: /Go back to the latest news/});
  const original = drawer.getByRole("link", {name: "Synthetic city dispatch"});
  await expect(clock.getByText(/Archive/)).toBeVisible();
  await expect(drawer.getByRole("heading", {name: "Fixture region, Fixture country"})).toBeVisible();
  await expect(drawer.getByText("The map shows only the headlines listed here.")).toBeAttached();
  await expect(original).toBeAttached();
  await page.evaluate(() => document.fonts.ready);

  const bounds = async (locator: Locator) => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("Expected a visible phone control");
    return box;
  };
  const statusBox = await bounds(clock);
  const navBox = await bounds(nav);
  expect(statusBox.y + statusBox.height / 2).toBeCloseTo(navBox.y + navBox.height / 2, 0);
  for (const name of ["Search", "Timeline", "Share"]) {
    const target = await bounds(nav.getByRole("button", {name, exact: true}));
    expect(target.width).toBeGreaterThanOrEqual(32);
    expect(target.height).toBeGreaterThanOrEqual(32);
  }

  await expect(topic).toContainText("Topic · dispatch");
  await expect(replay).toContainText("Replay ·");
  const topicBox = await bounds(topic);
  const replayBox = await bounds(replay);
  expect(replayBox.y).toBeCloseTo(topicBox.y, 0);
  await expect(drawer.getByRole("combobox", {name: "Source language"})).toHaveValue("en");

  let opened = false;
  await context.route("https://*.example/example/*", route => {opened = true; return route.abort();});
  const point = await original.evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const {left, top, width, height, bottom} = text.getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    return {x, y, visible: bottom <= innerHeight && el.contains(document.elementFromPoint(x, y))};
  });
  expect(point.visible).toBe(true);
  await page.touchscreen.tap(point.x, point.y);
  await expect.poll(() => opened).toBe(true);
  await expect(page.locator("[data-detent=peek]")).toBeVisible();
});
