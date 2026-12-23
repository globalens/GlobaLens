// A place chosen in the search names the page until the globe moves away from it.
import { expect, test, type Page } from "@playwright/test";

const at = (page: Page) => new URL(page.url()).searchParams;
const heading = (page: Page, name: string) => page.locator("#reader-headlines").getByRole("heading", { name, exact: true, level: 2 });
async function search(page: Page, text: string) {
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("searchbox").fill(text);
}
async function goToKeyWest(page: Page) {
  await page.goto("/?ll=20,30&r=150");
  await expect(page.locator("[data-webgl=ready]")).toBeVisible();
  await search(page, "Key West");
  await page.getByRole("button", { name: /^Key West, United States/ }).click();
  await expect(heading(page, "Key West, United States")).toBeVisible();
}

test("a click names the page after the town, a zoom keeps the name, and a move gives it up", async ({ page }) => {
  await goToKeyWest(page);
  await expect(page.getByText("News within 150 km of")).toBeVisible();
  const globe = page.getByRole("region", { name: "Interactive globe" });
  await expect.poll(() => at(page).get("r")).toBe("150");
  await globe.focus();
  await globe.press("+");
  await expect.poll(() => Number(at(page).get("r"))).toBeLessThan(149);
  await expect(heading(page, "Key West, United States")).toBeVisible();
  await globe.press("ArrowUp");
  await expect(heading(page, "Key West, United States")).toHaveCount(0);
  // The name went with the move, so a reload does not bring it back.
  await page.reload();
  await expect(page.locator("[data-webgl=ready]")).toBeVisible();
  await expect(heading(page, "Key West, United States")).toHaveCount(0);
});

test("Enter names one Springfield, with its state", async ({ page }) => {
  await page.goto("/?ll=20,30&r=150");
  await search(page, "Springfield, Missouri");
  await expect(page.getByRole("button", { name: /^Springfield, Missouri, United States/ })).toBeVisible();
  await page.getByRole("searchbox").press("Enter");
  await expect(heading(page, "Springfield, Missouri, United States")).toBeVisible();
});

test("Back and Forward bring the name of each place", async ({ page }) => {
  await goToKeyWest(page);
  await search(page, "Bergamo");
  await page.getByRole("button", { name: /^Bergamo, Italy/ }).click();
  await expect(heading(page, "Bergamo, Italy")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Key West, United States")).toBeVisible();
  await page.goBack();
  await expect.poll(() => at(page).get("ll")).toBe("20,30");
  await expect(heading(page, "Key West, United States")).toHaveCount(0);
  await page.goForward();
  await expect(heading(page, "Key West, United States")).toBeVisible();
});

test("a reload keeps the name, and a shared link does not carry it", async ({ page, browser }) => {
  await goToKeyWest(page);
  await page.reload();
  await expect(page.locator("[data-webgl=ready]")).toBeVisible();
  await expect(heading(page, "Key West, United States")).toBeVisible();
  expect(decodeURIComponent(page.url())).not.toMatch(/key.?west/i);
  const other = await (await browser.newContext()).newPage();
  await other.goto(page.url());
  await expect(other.locator("[data-webgl=ready]")).toBeVisible();
  await expect.poll(() => at(other).get("ll")).toBe(at(page).get("ll"));
  await expect(heading(other, "Key West, United States")).toHaveCount(0);
  await other.context().close();
});

test("a country goes to its capital, which names the page", async ({ page }) => {
  await page.goto("/?ll=20,30&r=150");
  await search(page, "Japan");
  await page.getByRole("button", { name: /^Japan/ }).first().click();
  await expect(heading(page, "Tokyo, Japan")).toBeVisible();
});

test("a shared link names the state, a small turn keeps the name, and a long one gives it up", async ({ page, browser }) => {
  await page.goto("/?ll=20,30&r=150");
  await expect(page.locator("[data-webgl=ready]")).toBeVisible();
  await search(page, "Florida");
  await page.getByRole("button", { name: /^Florida, United States/ }).click();
  await expect(heading(page, "Florida, United States")).toBeVisible();
  expect(at(page).get("region")).toBe("US-FL");
  const other = await (await browser.newContext()).newPage();
  await other.goto(page.url());
  await expect(heading(other, "Florida, United States")).toBeVisible();
  await expect(other.getByText("News in and around", { exact: true })).toBeVisible();
  const globe = other.getByRole("region", { name: "Interactive globe" });
  await expect(other.locator("[data-webgl=ready]")).toBeVisible();
  await globe.focus();
  const before = at(other).get("ll");
  await globe.press("ArrowUp");
  await expect.poll(() => at(other).get("ll")).not.toBe(before);
  await expect(heading(other, "Florida, United States")).toBeVisible();
  for (let i = 0; i < 12; i++) await globe.press("ArrowUp");
  await expect(heading(other, "Florida, United States")).toHaveCount(0);
  await expect.poll(() => at(other).has("region")).toBe(false);
  await other.context().close();
});

test("a link writes no text of its own into the page", async ({ page }) => {
  for (const region of ["US-ZZ", "Free gifts", "US-FL"]) {
    // The last one is a real state, but the ring stands in Africa.
    await page.goto("/?ll=20,30&r=150&region=" + encodeURIComponent(region));
    await expect(page.locator("[data-webgl=ready]")).toBeVisible();
    await expect(page.locator("#reader-headlines").getByRole("heading", { level: 2 })).not.toHaveText(/Free|Florida|ZZ/);
  }
});
