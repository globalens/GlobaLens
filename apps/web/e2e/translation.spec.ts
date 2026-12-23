// English lines from the visitor's own browser (ADR-0043). The translator is a stand-in with the
// real one's rules: Chrome 159 lets one click start one download, and refuses a download without one.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface Fake { created: string[]; finish(lang: string): void; fail(lang: string): void; refuse(): void; progress(lang: string, part: number): void }
type WithFake = Window & { fake: Fake };

async function translator(page: Page, packs: Record<string, string>) {
  await page.addInitScript(given => {
    const packs: Record<string, string> = { ...given, ...JSON.parse(sessionStorage.getItem("packs") ?? "{}") };
    const open: Record<string, { finish(): void; fail(): void; progress(part: number): void }> = {};
    const created: string[] = [];
    let spent = 0;
    let clicks = 0;
    let refusals = 0;
    addEventListener("click", () => { clicks++; }, true);
    Object.assign(window, { fake: {
      created,
      finish: (lang: string) => open[lang]?.finish(),
      fail: (lang: string) => open[lang]?.fail(),
      progress: (lang: string, part: number) => open[lang]?.progress(part),
      refuse: () => { refusals++; },
    } });
    Object.defineProperty(window, "Translator", { configurable: true, value: {
      availability: async ({ sourceLanguage }: { sourceLanguage: string }) => packs[sourceLanguage] ?? "unavailable",
      create: ({ sourceLanguage: lang, signal, monitor }: { sourceLanguage: string; signal: AbortSignal;
        monitor(target: EventTarget): void }) => new Promise((resolve, reject) => {
        const made = { translate: async (text: string) => refusals-- > 0 ? Promise.reject(new Error("passing")) : "<em>" + lang + "</em> line, " + text.length + " letters", destroy() {} };
        if (packs[lang] === "available") { created.push(lang); resolve(made); return; }
        if (clicks <= spent) { reject(new DOMException("Requires a user gesture", "NotAllowedError")); return; }
        spent = clicks;
        created.push(lang);
        const target = new EventTarget();
        monitor(target);
        signal.addEventListener("abort", () => reject(signal.reason));
        open[lang] = {
          finish() { packs[lang] = "available"; sessionStorage.setItem("packs", JSON.stringify(packs)); resolve(made); },
          fail() { reject(new DOMException("no network", "NetworkError")); },
          progress(part) { target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: part })); },
        };
      }),
    } });
  }, packs);
}
const tell = (page: Page, what: "finish" | "fail", lang: string) =>
  page.evaluate(([what, lang]) => { (window as unknown as WithFake).fake[what as "finish"](lang as string); }, [what, lang]);
const created = (page: Page) => page.evaluate(() => (window as unknown as WithFake).fake.created);

async function open(page: Page, query = "") {
  const pointer = new URL("./fixtures/reader-scripts/now.json", import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({ path: pointer.pathname }));
  await page.goto("/?ll=20,30" + query);
  const list = page.getByRole("region", { name: "Headlines from this area" });
  await expect(list.locator("a[lang=ar]").first()).toBeVisible();
  const row = (lang: string) => list.locator("li").filter({ has: page.locator(`> a[lang=${lang}]`) }).first();
  return { list, row };
}
const serious = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations
  .filter(v => v.impact === "serious" || v.impact === "critical");

test("a headline is translated in its row, after the visitor agrees to the download", async ({ page }) => {
  await translator(page, { ar: "downloadable" });
  const { row } = await open(page);
  const arabic = row("ar");
  const requests: string[] = [];
  page.on("request", request => requests.push(decodeURI(request.url()) + (request.postData() ?? "")));

  await arabic.getByRole("button", { name: "Translate", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(arabic.getByText(/downloads a language pack, about 60 to 80 MB/)).toBeVisible();
  expect(await created(page)).toEqual([]);
  const agree = arabic.getByRole("button", { name: "Download and translate" });
  await expect(agree).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(arabic.getByRole("button", { name: "Stop" })).toBeFocused();
  await page.evaluate(() => (window as unknown as WithFake).fake.progress("ar", 0.42));
  await expect(arabic.getByRole("progressbar", { name: "Getting the Arabic pack" })).toHaveAttribute("value", "42");
  expect(await serious(page)).toEqual([]);
  await tell(page, "finish", "ar");

  const line = arabic.locator("p[lang=en]");
  await expect(line).toContainText("<em>ar</em> line");
  await expect(line).toContainText("Machine translation · device");
  await expect(line).toHaveAttribute("dir", "ltr");
  await expect(line).toBeFocused();
  await expect(arabic.locator("em")).toHaveCount(0);
  await expect(arabic.locator("> a")).toHaveAttribute("dir", "rtl");
  expect(requests.filter(text => /[\u0600-\u06ff]/u.test(text))).toEqual([]);
});

test("one choice translates every headline, is remembered, and offers each missing pack by name", async ({ page }) => {
  await translator(page, { ar: "available", hi: "downloadable", ja: "available" });
  const { list, row } = await open(page);
  await row("ar").getByRole("button", { name: "Translate", exact: true }).click();
  await row("ar").getByRole("button", { name: "Translate every headline" }).click();
  await row("ja").scrollIntoViewIfNeeded();
  await expect(row("ja").locator("p[lang=en]")).toContainText("ja line".replace("ja", "<em>ja</em>"));
  expect(await created(page)).not.toContain("hi");
  // The row that waits for a pack says so, and offers it where the reader is.
  await expect(row("hi")).toContainText("Needs a pack, about 60 to 80 MB.");
  await expect(row("hi").getByRole("button", { name: "Translate", exact: true })).toHaveCount(0);
  await row("hi").getByRole("button", { name: "Get Hindi" }).focus();
  await page.keyboard.press("Enter");
  await expect(row("hi").getByRole("button", { name: "Stop" })).toBeFocused();
  await tell(page, "finish", "hi");
  await row("hi").scrollIntoViewIfNeeded();
  await expect(row("hi").locator("p[lang=en]")).toContainText("Machine translation · device");
  expect(await serious(page)).toEqual([]);

  await page.reload();
  // Lines are made as rows come near the visible part of the list. On a phone this one starts further down.
  await row("ar").scrollIntoViewIfNeeded();
  await expect(row("ar").locator("p[lang=en]")).toContainText("Machine translation · device");
  await list.getByRole("button", { name: "Turn off" }).click();
  await page.reload();
  await expect(row("ar").getByRole("button", { name: "Translate", exact: true })).toBeVisible();
});

test("a download can be stopped, can fail, and can be tried again", async ({ page }) => {
  await translator(page, { ar: "downloadable" });
  const { row } = await open(page);
  const arabic = row("ar");
  const start = async () => {
    await arabic.getByRole("button", { name: "Translate", exact: true }).click();
    await arabic.getByRole("button", { name: "Download and translate" }).click();
  };
  await start();
  await arabic.getByRole("button", { name: "Stop" }).click();
  await expect(arabic.getByRole("button", { name: "Translate", exact: true })).toBeFocused();
  await start();
  await tell(page, "fail", "ar");
  await expect(arabic.getByText("The Arabic pack didn’t download.")).toBeVisible();
  await arabic.getByRole("button", { name: "Try again" }).click();
  await tell(page, "finish", "ar");
  await expect(arabic.locator("p[lang=en]")).toContainText("Machine translation · device");
});

test("a headline the translator gave no line for can be tried again", async ({ page }) => {
  await translator(page, { ar: "available" });
  const { row } = await open(page);
  await page.evaluate(() => { (window as unknown as WithFake).fake.refuse(); });
  await row("ar").getByRole("button", { name: "Translate", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(row("ar").getByText("The translator gave no answer for this title.")).toBeVisible();
  await expect(row("ar").getByRole("button", { name: "Try again" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row("ar").locator("p[lang=en]")).toContainText("Machine translation · device");
  await expect(row("ar").locator("p[lang=en]")).toBeFocused();
});

test("the keyboard stays with the note when one of its buttons goes away", async ({ page }) => {
  await translator(page, { ar: "available", hi: "downloadable", ja: "downloadable" });
  const { list, row } = await open(page);
  await row("ar").getByRole("button", { name: "Translate", exact: true }).click();
  // Pressed in a row, the choice is confirmed in that row, so the reader keeps their place.
  await row("ar").getByRole("button", { name: "Translate every headline" }).focus();
  await page.keyboard.press("Enter");
  const chosen = "Your browser adds the missing English lines, on this device.";
  await expect(row("ar").getByText(chosen)).toBeFocused();

  const note = list.locator("div").filter({ has: page.getByRole("button", { name: "Turn off" }) }).last();
  const press = async (name: string) => {
    await note.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.press("Enter");
  };
  await press("Get Hindi");
  await expect(note.getByRole("button", { name: "Get Hindi" })).toHaveCount(0);
  await expect(note.getByText(chosen)).toBeFocused();
  await press("Stop");
  await expect(note.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(note.getByText(chosen)).toBeFocused();
  await press("Turn off");
  await expect(list.getByText("Your browser can add the missing English lines.")).toBeFocused();
  await list.getByRole("button", { name: "Translate every headline" }).first().focus();
  await page.keyboard.press("Enter");
  await expect(note.getByText(chosen)).toBeFocused();
});

test("only headlines near the screen are translated, not the whole list", async ({ page, isMobile }) => {
  await page.addInitScript(() => { localStorage.setItem("globalens-translate", "all"); });
  await translator(page, { es: "available" });
  await page.route("**/data/now.json", route => route.continue({ url: new URL("moving-list/foreign.json", route.request().url()).href }));
  await page.goto("/?ll=20,30" + (isMobile ? "&drawer=full" : ""));
  const rows = page.getByRole("region", { name: "Headlines from this area" }).locator("li:has(> a)");
  await expect(rows).toHaveCount(50);
  await expect(rows.first().locator("p[lang=en]")).toContainText("Machine translation · device");
  const last = rows.last().locator("p[lang=en]");
  await expect(last).toHaveCount(0);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(last).toContainText("Machine translation · device");
});

test("a browser without a translator says so and offers nothing", async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, "Translator"); });
  const { list, row } = await open(page);
  // Said once above the list, not again under every headline.
  await expect(list.getByText(/Chrome and Edge on a computer can add one/)).toHaveCount(1);
  await expect(list.getByText(/No English line|no translator/)).toHaveCount(0);
  await expect(row("ar").locator(":scope > p")).toHaveCount(0);
  await expect(list.getByRole("button", { name: /Translate|Get / })).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
});

test("a language the browser cannot translate is named", async ({ page }) => {
  await translator(page, { hi: "available" });
  const { row } = await open(page);
  await expect(row("ar").getByText("No English line. This browser can’t translate Arabic right now.")).toBeVisible();
  await expect(row("ar").getByRole("button", { name: "Translate" })).toHaveCount(0);
});

test("the pinned map card offers the same line", async ({ page }) => {
  await translator(page, { ar: "available" });
  const { row } = await open(page);
  await row("ar").getByRole("button", { name: /Show on map/ }).click();
  const pin = page.getByRole("complementary", { name: "Placed using GDELT data" });
  await pin.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(pin.locator("p[lang=en]")).toContainText("Machine translation · device");
});

test("worldwide results offer the same line", async ({ page }) => {
  await translator(page, { ja: "available" });
  await page.route("**/terms-*.json", route => route.fulfill({ json: { dispatch: [0] } }));
  await page.route("**/rows-0.json", async route => {
    const [[, , hash, place, [[iv, key, t, outlet]]]] = await (await route.fetch()).json();
    await route.fulfill({ json: [["地元の図書館で新しい展示 dispatch", 28, hash, place, [[iv, key, t, outlet, null]]]] });
  });
  // The standing feed has a worldwide search index. The one with several scripts has none.
  await page.goto("/?ll=20,30");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("searchbox").fill("dispatch");
  await page.getByRole("button", { name: "Search worldwide" }).click();
  const world = page.getByRole("region", { name: "Worldwide headlines" });
  await world.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(world.locator("p[lang=en]").first()).toContainText("Machine translation · device");
});
