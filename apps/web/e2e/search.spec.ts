// What Enter does in the search box: a whole place name moves the globe, other words search the headlines.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const at = (page: Page) => new URL(page.url()).searchParams;
async function type(page: Page, text: string) {
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("searchbox").fill(text);
}

for (const word of ["war", "oil", "ai", "orange", "mary", "island", "reading", "strike", "Manhattan", "luck", "campaña"]) {
  test(`Enter on "${word}" searches headlines and does not move the globe`, async ({ page }) => {
    await page.goto("/?ll=20,30");
    await type(page, word);
    await page.getByRole("searchbox").press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => at(page).get("q")).toBe(word);
    expect(at(page).get("ll")).toBe("20,30");
  });
}

for (const [typed, latitude] of [["kiev", /^50\./], ["東京", /^35\./], ["القاهرة", /^30\./], ["Deutschland", /^52\./]] as const) {
  test(`Enter on "${typed}" goes to the place, even before its other names have loaded`, async ({ page }) => {
    let arrive = () => {};
    const names = new Promise<void>(resolve => { arrive = resolve; });
    await page.route("**/place-names/*.json", async route => { await names; await route.continue(); });
    await page.goto("/?ll=20,30");
    await type(page, typed);
    await page.getByRole("searchbox").press("Enter");
    await expect(page.getByText("Checking place names…")).toBeVisible();
    expect(at(page).get("ll")).toBe("20,30");
    arrive();
    await expect.poll(() => at(page).get("ll")).toMatch(latitude);
    expect(at(page).has("q")).toBe(false);
  });
}

test("the box says what Enter will do, and the arrow keys reach every choice", async ({ page }) => {
  await page.goto("/?ll=20,30");
  await type(page, "war");
  const field = page.getByRole("searchbox");
  await expect(field).toHaveAccessibleDescription("Enter finds headlines in this area.");
  await field.press("ArrowDown");
  await expect(page.getByRole("button", { name: /Find headlines in this area/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(field).toBeFocused();
  await field.fill("Warsaw");
  await expect(field).toHaveAccessibleDescription("Enter goes to Warsaw, Poland.");
  await field.press("ArrowDown");
  await expect(page.getByRole("button", { name: /^Warsaw, Poland/ })).toBeFocused();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => at(page).get("ll")).toMatch(/^52\./);
});

test("when the other spellings cannot load, English names still work and other words search headlines", async ({ page }) => {
  await page.route("**/place-names/*.json", route => route.abort());
  await page.goto("/?ll=20,30");
  await type(page, "Tokyo");
  await page.getByRole("searchbox").press("Enter");
  await expect.poll(() => at(page).get("ll")).toMatch(/^35\./);
  await type(page, "東京");
  await page.getByRole("searchbox").press("Enter");
  await expect.poll(() => at(page).get("q")).toBe("東京");
});

const list = (page: Page) => page.getByRole("region", { name: "Headlines from this area" });
/** Everything the list's status line says, in order, from now on. */
async function heard(page: Page) {
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => {
      const text = document.querySelector("#reader-headlines section[data-language] [role=status]")?.textContent;
      if (text && said.at(-1) !== text) said.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said);
}

test("words that nothing here has bring the whole world's headlines, said once, with a way back", async ({ page, isMobile }) => {
  await page.goto("/?ll=-35,140");
  await expect(list(page).getByRole("status")).toBeAttached();
  const searches: string[] = [];
  page.on("request", request => { if (request.url().includes("/reader-search/")) searches.push(request.url()); });
  const said = await heard(page);
  await type(page, "dispatch");
  await page.waitForTimeout(500);
  expect(searches).toEqual([]); // Typing asks for nothing.
  await page.getByRole("searchbox").press("Enter");
  if (isMobile) await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent", "half");
  const world = list(page).getByRole("list", { name: "Worldwide headlines" });
  await expect(world.getByRole("link", { name: "Synthetic city dispatch" })).toBeVisible();
  const sentence = "No headlines with “dispatch” here, so these come from the whole world.";
  await expect(list(page).getByRole("status")).toHaveText(sentence);
  expect((await said()).filter(text => text === sentence)).toHaveLength(1);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  // A result leads to its place, and Back leads to that result again.
  const pin = world.getByRole("button", { name: /Show on map/ }).first();
  await pin.click();
  await expect.poll(() => Number(at(page).get("ll")?.split(",")[0])).toBeCloseTo(20, 2);
  await page.goBack();
  await expect.poll(() => at(page).get("ll")).toBe("-35,140");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(world.getByRole("link", { name: "Synthetic city dispatch" }).first()).toBeFocused();
  await list(page).getByRole("button", { name: /^(Show all news|Clear the topic)/ }).click();
  await expect.poll(() => at(page).has("q")).toBe(false);
});

test("words that the whole day lacks say so and offer another word", async ({ page }) => {
  await page.goto("/?ll=20,30&q=nothing-like-this");
  await expect(list(page).getByRole("status")).toHaveText("Found no headlines with “nothing-like-this” on this day’s map.");
  // The whole day was searched, so nothing older can be left.
  await expect(list(page).getByRole("button", { name: "Show more headlines" })).toHaveCount(0);
  await expect(list(page).getByRole("button", { name: /^Show all news/ })).toBeAttached();
  await list(page).getByRole("button", { name: "Try another word" }).press("Enter");
  const field = page.getByRole("searchbox");
  await expect(field).toBeFocused();
  // The old words are selected, so the first letter replaces them.
  await page.keyboard.type("war");
  await expect(field).toHaveValue("war");
});

/** A day with 100 headlines near 20° N 30° E, each in a file of its own, that the index files under "dispatch". */
async function longDay(page: Page, title: (i: number) => string) {
  await page.route("**/reader-search/v3/*/places.json", route => route.fulfill({ json: { v: 3, chunk: 1, parts: 1, squares: [110 * 360 + 210, 100], areas: [] } }));
  await page.route("**/reader-search/v3/*/terms-0.json", route => route.fulfill({ json: { dispatch: Array.from({ length: 100 }, (_, i) => i) } }));
  await page.route("**/reader-search/v3/*/rows-*.json", route => {
    const i = Number(/rows-(\d+)/.exec(route.request().url())?.[1]);
    return route.fulfill({ json: [[title(i), 28, "hash" + i, [26534, 15505, 11368], [[1000 - i, i, 29_000_000, "daily.example", null]]]] });
  });
}

test("a list that stopped early says that not all was searched, and that the newest are shown", async ({ page }) => {
  await longDay(page, i => `Synthetic dispatch ${"abcdefghij"[i % 10]}${"klmnopqrst"[Math.floor(i / 10)]} arrives`);
  await page.goto("/?ll=20,30&q=dispatch&lang=en");
  await expect(list(page).getByRole("status")).toHaveText("No headlines with “dispatch” here so far. Not all of them were searched. These come from the whole world. The newest ones are shown. They are in all languages.");
  await expect(list(page).getByRole("list", { name: "Worldwide headlines" }).getByRole("listitem")).toHaveCount(12);
});

test("a day that was searched in part does not say that it lacks the words", async ({ page }) => {
  await longDay(page, () => "Synthetic report without the word");
  await page.goto("/?ll=20,30&q=dispatch");
  await expect(list(page).getByRole("status")).toHaveText("The newest headlines on this day’s map have no “dispatch”. The older ones were not searched.");
  await expect(list(page).getByText("Look in reports placed only in a country or region")).toBeAttached();
});

test("one hour of an empty area says that the worldwide headlines are of the whole day", async ({ page }) => {
  await page.goto("/?ll=-35,140&q=dispatch&at=2026-11-30T00&span=1");
  await expect(list(page).getByRole("status")).toHaveText("No headlines with “dispatch” here at this time, so these come from the whole world and the whole day.");
});

test("with a language chosen, the page says that the worldwide headlines are in all of them", async ({ page }) => {
  await page.goto("/?ll=-35,140&q=dispatch&lang=en");
  await expect(list(page).getByRole("status")).toHaveText("No headlines with “dispatch” here, so these come from the whole world. They are in all languages.");
});

test("words that the whole day lacks are not looked for in a country, but a search that failed leaves that way open", async ({ page }) => {
  await page.route("**/reader-search/v3/*/terms-*.json", route => route.abort());
  await page.goto("/?ll=20,30&q=nothing-like-this");
  const broader = list(page).getByText("Look in reports placed only in a country or region");
  await expect(list(page).getByRole("status")).toHaveText("No headlines with “nothing-like-this” here. Worldwide search could not load.");
  await expect(broader).toBeAttached();
  await page.unroute("**/reader-search/v3/*/terms-*.json");
  await list(page).getByRole("button", { name: "Search worldwide" }).press("Enter");
  await expect(list(page).getByRole("status")).toHaveText("Found no headlines with “nothing-like-this” on this day’s map.");
  await expect(broader).toHaveCount(0);
  await expect(list(page).getByRole("button", { name: /^(Country|State|Region)/ })).toHaveCount(0);
});

test("a misspelled place without headlines is offered again on the empty page", async ({ page }) => {
  await page.goto("/?ll=20,30&q=Johanesburg");
  await expect(list(page).getByRole("status")).toHaveText("Found no headlines with “Johanesburg” on this day’s map.");
  await list(page).getByRole("button", { name: "Did you mean Johannesburg, South Africa?" }).press("Enter");
  await expect.poll(() => at(page).get("ll")).toMatch(/^-26\./);
  expect(at(page).has("q")).toBe(false);
});

test("a worldwide search that fails says so and can be tried again", async ({ page }) => {
  await page.route("**/reader-search/v3/*/terms-*.json", route => route.abort());
  await page.goto("/?ll=-35,140&q=dispatch");
  await expect(list(page).getByRole("status")).toHaveText("No headlines with “dispatch” here. Worldwide search could not load.");
  await page.unroute("**/reader-search/v3/*/terms-*.json");
  await list(page).getByRole("button", { name: "Search worldwide" }).press("Enter");
  // The button is gone, and the keyboard goes on at the first thing that it brought.
  await expect(list(page).getByRole("list", { name: "Worldwide headlines" }).getByRole("link").first()).toBeFocused();
});

test("a headline that names only a country is found in the world and has no map button", async ({ page }) => {
  await page.goto("/?ll=-35,140&q=country%20dispatch");
  const row = list(page).getByRole("list", { name: "Worldwide headlines" }).getByRole("listitem");
  await expect(row.getByRole("link", { name: "Synthetic country dispatch" })).toBeVisible();
  await expect(row.getByRole("button", { name: /Show on map/ })).toHaveCount(0);
});

test("without the index, the ring still finds its headlines", async ({ page }) => {
  await page.route("**/reader-search/v3/*/*.json", route => route.abort());
  await page.goto("/?ll=20,30&q=dispatch");
  await expect(list(page).getByRole("link", { name: "Synthetic city dispatch" })).toBeVisible();
  await expect(list(page).getByRole("list", { name: "Worldwide headlines" })).toHaveCount(0);
});

test("turning the globe over an empty sea says the sentence once", async ({ page }) => {
  await page.goto("/?ll=-35,140&q=dispatch");
  const world = list(page).getByRole("list", { name: "Worldwide headlines" });
  await expect(world).toBeVisible();
  const said = await heard(page);
  let asked = 0;
  page.on("request", request => { if (request.url().includes("/reader-search/")) asked++; });
  const globe = page.getByRole("region", { name: "Interactive globe" });
  await globe.focus();
  for (let i = 0; i < 3; i++) {
    const before = at(page).get("ll");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => at(page).get("ll")).not.toBe(before);
  }
  await page.waitForTimeout(500);
  await expect(world).toBeVisible();
  expect((await said()).length).toBeLessThanOrEqual(1);
  // The answer for the world is remembered.
  expect(asked).toBe(0);
});

test("the map headline of a worldwide result takes the keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone has no keyboard here");
  await page.goto("/?ll=-35,140&q=city%20dispatch");
  await list(page).getByRole("button", { name: /Show on map/ }).first().press("Enter");
  await expect(page.getByRole("button", { name: "Close map headline" })).toBeFocused();
});

test("Florida goes to the state, with a ring around all of it", async ({ page }) => {
  await page.goto("/?ll=20,30&r=150");
  await type(page, "Florida");
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByRole("heading", { name: "Florida, United States", exact: true, level: 2 })).toBeVisible();
  await expect(page.getByText("News in and around", { exact: true })).toBeVisible();
  await expect.poll(() => at(page).get("ll")).toMatch(/^28\./);
  await expect.poll(() => Number(at(page).get("r"))).toBeGreaterThan(400);
  expect(Number(at(page).get("r"))).toBeLessThan(500);
});

test("Georgia offers the country and the state", async ({ page }) => {
  await page.goto("/?ll=20,30");
  await type(page, "Georgia");
  const box = page.getByRole("dialog");
  await expect(box.getByRole("button", { name: "Georgia, United States" })).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveAccessibleDescription("Enter goes to Georgia.");
});

test("the towns load with the search box, and Enter goes to one", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", request => { if (request.url().includes("/place-names/")) asked.push(new URL(request.url()).pathname); });
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible();
  expect(asked).toEqual([]);
  await type(page, "Key West");
  await expect(page.getByRole("button", { name: /^Key West, United States/ })).toBeVisible();
  await expect.poll(() => [...new Set(asked)].sort()).toEqual(["latin", "regions-latin", "regions", "towns-latin", "towns"].map(name => `/place-names/${name}.json`));
  await page.getByRole("searchbox").press("Enter");
  await expect.poll(() => at(page).get("ll")).toMatch(/^24\./);
  expect(at(page).has("q")).toBe(false);
});

test("Enter waits 10 seconds for a file that never arrives, then searches the headlines", async ({ page }) => {
  await page.route("**/place-names/towns*.json", () => {/* Never answered. */});
  await page.goto("/?ll=20,30");
  await type(page, "strike");
  const pressed = Date.now();
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByText("Checking place names…")).toBeVisible();
  await expect.poll(() => at(page).get("q"), { timeout: 15_000 }).toBe("strike");
  expect(Date.now() - pressed).toBeGreaterThan(9_000);
  expect(at(page).get("ll")).toBe("20,30");
});

test("Enter goes to a city without waiting for the towns", async ({ page }) => {
  await page.route("**/place-names/towns*.json", () => {/* Never answered. */});
  await page.goto("/?ll=20,30");
  await type(page, "Tokyo");
  await page.getByRole("searchbox").press("Enter");
  await expect.poll(() => at(page).get("ll")).toMatch(/^35\./);
});

test("towns with one name show their state", async ({ page }) => {
  await page.goto("/?ll=20,30");
  await type(page, "Springfield");
  await expect(page.getByRole("button", { name: /^Springfield, Illinois, United States/ })).toBeVisible();
  await page.getByRole("button", { name: /^Springfield, Missouri, United States/ }).click();
  await expect.poll(() => at(page).get("ll")).toMatch(/^37\./);
});

test("requests carry only the site's name, never the words in the address", async ({ page }) => {
  await page.goto("/?ll=20,30&q=secretword");
  const names = page.waitForRequest("**/place-names/arabic.json");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("searchbox").fill("القاهرة");
  const { referer } = await (await names).allHeaders();
  expect(referer).toBe(new URL("/", page.url()).href);
});

test("a misspelled city is offered, and Enter still searches headlines", async ({ page }) => {
  await page.goto("/?ll=20,30");
  await type(page, "Lodnon");
  const box = page.getByRole("dialog");
  await expect(box.getByRole("heading", { name: "Did you mean" })).toBeVisible();
  const london = box.getByRole("button", { name: "London, United Kingdom" });
  await expect(london).toBeVisible();
  await page.getByRole("searchbox").press("Enter");
  await expect.poll(() => at(page).get("q")).toBe("Lodnon");
  expect(at(page).get("ll")).toBe("20,30");
  await type(page, "Lodnon");
  await london.click();
  await expect.poll(() => at(page).get("ll")).toMatch(/^51\./);
});
