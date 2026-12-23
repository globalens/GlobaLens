import AxeBuilder from "@axe-core/playwright";
import {expect, test, type Locator, type Page} from "@playwright/test";
import {openAbout} from "./support";

const fixture = new URL("./fixtures/reader-scripts/now.json", import.meta.url);

/** The 33,000-row synthetic window that serve-map.ts generates for each run. */
async function serveDenseWindow(page: Page) {
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.route("**/data/now.json", route =>
    route.continue({url:new URL("dense-window/now.json", route.request().url()).href}));
}

type Held = Window & {__deadline?: () => void};

/** The page gives its worker three seconds. A slow machine can use them up before the worker answers or
 * the test acts, so here that time is over when the test says so. Set the clock first: it brings its own timers. */
async function holdDeadline(page: Page) {
  await page.addInitScript(() => {
    const set = window.setTimeout;
    window.setTimeout = ((run: () => void, delay?: number, ...rest: unknown[]) => {
      if (delay !== 3000) return set(run, delay, ...rest);
      (window as Held).__deadline = run;
      return set(run, 2 ** 31 - 1);
    }) as typeof window.setTimeout;
  });
  return {
    held: () => page.evaluate(() => "__deadline" in window),
    pass: () => page.evaluate(() => (window as Held).__deadline?.()),
  };
}

/** Turn the globe under sixfold CPU throttling; every changed camera sample must be timed. */
async function throttledTurns(page: Page, globe: Locator, perf: Locator) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", {rate:6});
  let empty = false;
  try {
    const before = Number(await perf.getAttribute("data-samples"));
    for (let i = 0; i < 24; i++) {
      await globe.press(i % 8 < 4 ? "Shift+ArrowRight" : "Shift+ArrowLeft");
      await expect.poll(() => perf.getAttribute("data-samples").then(Number)).toBeGreaterThan(before + i);
      empty ||= await page.locator("[data-lens-readout]").getAttribute("data-counted") === "0";
    }
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", {rate:1});
  }
  return {empty, p95:Number(await perf.getAttribute("data-p95"))};
}

test("the ring counts the selected reports and times actual camera turns", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  await page.route("**/data/now.json", route => route.fulfill({path:fixture.pathname}));
  await page.goto("/?ll=20,30&r=150");
  const meter = page.getByRole("region", {name:"News inside the ring"});
  await expect(meter).toContainText("6 reports");
  await expect(meter).toContainText("6 outlets");
  await expect(meter).toContainText("6 languages");
  // A small window is prepared on the page; no worker starts for it.
  await expect(page.locator("[data-lens-readout]")).toHaveAttribute("data-prepared", "page");
  // Landing announces nothing until the visitor opens the panel.
  const announcement = page.locator("[data-lens-readout] [role=status]");
  await expect(announcement).toHaveText("");
  await page.keyboard.press("Shift+P");
  const perf = page.getByRole("region", {name:"Speed of the numbers"});
  await expect(perf).toContainText("From a turn of the globe to new numbers");
  await expect(announcement).toHaveText("Speed of the numbers shown");
  // The control in the sheet about the map reflects the panel that the shortcut opened.
  const sheet = await openAbout(page);
  const toggle = page.getByRole("button", {name:"How fast the numbers follow the globe"});
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // The readout and the open sheet about the map.
  const scan = await new AxeBuilder({page}).include("[data-lens-readout]").include("#about-map").analyze();
  expect(scan.violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await toggle.click();
  await expect(perf).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(announcement).toHaveText("Speed of the numbers hidden");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  const filter = page.getByRole("combobox",{name:"Source language"});
  await filter.selectOption("en");
  await expect(meter).toContainText("1 report");
  await expect(meter).toContainText("1 outlet");
  await expect(meter).toContainText("1 language");
  await filter.selectOption("");
  await expect(meter).toContainText("6 reports");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await globe.focus();
  await globe.press("Shift+P");
  await expect(perf).toBeVisible();
  const {empty, p95} = await throttledTurns(page, globe, perf);
  expect(empty).toBe(true);
  expect(p95).toBeLessThan(16);
  await globe.press("Shift+P");
  await expect(perf).toBeHidden();
});

test("a window past the worker threshold prepares its outlets in the meter worker", async ({page}) => {
  test.slow(); // On GitHub this already takes half of the usual 30 seconds.
  await serveDenseWindow(page);
  const deadline = await holdDeadline(page);
  await page.goto("/?ll=20,30&r=150");
  const meter = page.getByRole("region", {name:"News inside the ring"});
  const readout = page.locator("[data-lens-readout]");
  await expect(readout).toHaveAttribute("data-prepared", "worker");
  expect(await deadline.held()).toBe(true);
  await expect(meter).toContainText(/\d reports/);
  await expect(meter).toContainText(/\d outlets/);
  await expect(meter).toContainText("6 languages");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await globe.focus();
  await globe.press("Shift+P");
  const perf = page.getByRole("region", {name:"Speed of the numbers"});
  await expect(perf).toBeVisible();
  // Each changed camera sample counts all 33,000 rows on the page with the worker's index.
  const {p95} = await throttledTurns(page, globe, perf);
  expect(p95).toBeLessThan(16);
  await expect(readout).toHaveAttribute("data-prepared", "worker");
});

test("a meter worker that never answers falls back at the deadline without timing the wait", async ({page}) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    // Drop only the meter's registration, an array of outlet columns, so its worker stays silent.
    Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: unknown[]) {
      if (Array.isArray(message) && message.length > 0 && message.every(part => part instanceof Uint32Array)) return;
      return (post as (this: Worker, ...args: unknown[]) => void).call(this, message, ...rest);
    };
  });
  await serveDenseWindow(page);
  const deadline = await holdDeadline(page);
  await page.goto("/?ll=20,30&r=150");
  const meter = page.getByRole("region", {name:"News inside the ring"});
  const readout = page.locator("[data-lens-readout]");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await globe.focus();
  await globe.press("Shift+P");
  const perf = page.getByRole("region", {name:"Speed of the numbers"});
  await expect(perf).toBeVisible();
  const centre = page.getByLabel("Middle of the ring");
  await expect(centre).toHaveText("20.00° N 30.00° E");
  await expect.poll(deadline.held).toBe(true);
  // This turn waits for preparation, so it must not enter the timing.
  await globe.press("Shift+ArrowRight");
  await expect(centre).not.toHaveText("20.00° N 30.00° E");
  await deadline.pass();
  await expect(readout).toHaveAttribute("data-prepared", "fallback");
  await expect(meter).toContainText(/\d report/);
  await expect(perf).toHaveAttribute("data-samples", "0");
  for (let i = 0; i < 4; i++) {
    await globe.press("Shift+ArrowLeft");
    await expect.poll(() => perf.getAttribute("data-samples").then(Number)).toBeGreaterThan(i);
  }
  expect(Number(await perf.getAttribute("data-p95"))).toBeLessThan(16);
});

for (const [width, height] of [[390, 844], [320, 568], [1280, 800], [1920, 1080]] as const) {
  test(`the readout and the low-detail notice stack without overlapping at ${width}px`, async ({page}, info) => {
    test.skip((width < 768) !== (info.project.name === "phone"), "each project checks its own screen sizes");
    await page.setViewportSize({width, height});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
    await page.route("**/data/now.json", route => route.fulfill({path:fixture.pathname}));
    await page.route("https://tiles.openfreemap.org/**", route => route.abort());
    // A small ring asks for detail tiles, whose failure selects the low-detail map.
    await page.goto("/?ll=20,30&r=32");
    const notice = page.getByText("Showing the low-detail map.", {exact:true});
    await expect(notice).toBeVisible({timeout:15_000});
    await expect(page.getByRole("region", {name:"News inside the ring"})).toContainText("6 reports");
    // The open timing panel is the tallest the readout gets.
    await page.keyboard.press("Shift+P");
    await expect(page.getByRole("region", {name:"Speed of the numbers"})).toBeVisible();
    const readout = await page.locator("[data-lens-readout]").boundingBox();
    const warning = await notice.boundingBox();
    const map = await page.getByRole("region", {name:"Interactive globe"}).boundingBox();
    if (!readout || !warning || !map) throw new Error("Missing readout, notice or map bounds");
    const overlaps = readout.x < warning.x + warning.width && warning.x < readout.x + readout.width &&
      readout.y < warning.y + warning.height && warning.y < readout.y + readout.height;
    expect(overlaps).toBe(false);
    for (const box of [readout, warning]) {
      expect(box.x).toBeGreaterThanOrEqual(map.x);
      expect(box.x + box.width).toBeLessThanOrEqual(map.x + map.width);
      expect(box.y).toBeGreaterThanOrEqual(map.y);
    }
  });
}
