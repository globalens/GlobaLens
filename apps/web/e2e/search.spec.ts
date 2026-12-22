// What Enter does in the search box: a whole place name moves the globe, other words search the headlines.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const at = (page: Page) => new URL(page.url()).searchParams;
async function type(page: Page, text: string) {
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("searchbox").fill(text);
}

for (const word of ["war", "oil", "ai", "orange", "mary", "island", "reading", "strike", "Florida", "Manhattan", "luck", "campaña"]) {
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

test("a topic with nothing in this area can be searched worldwide from the list", async ({ page }) => {
  await page.goto("/?ll=20,30&q=nothing-like-this");
  await page.getByRole("region", { name: "Headlines from this area" }).getByRole("button", { name: /Search worldwide/ }).click();
  await expect(page.getByRole("searchbox")).toHaveValue("nothing-like-this");
  await expect(page.getByText("No headlines with “nothing-like-this” anywhere in this day’s news.")).toBeVisible();
});

test("the towns load with the search box, and Enter goes to one", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", request => { if (request.url().includes("/place-names/")) asked.push(new URL(request.url()).pathname); });
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible();
  expect(asked).toEqual([]);
  await type(page, "Key West");
  await expect(page.getByRole("button", { name: /^Key West, United States/ })).toBeVisible();
  expect([...new Set(asked)].sort()).toEqual(["/place-names/latin.json", "/place-names/towns-latin.json", "/place-names/towns.json"]);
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
