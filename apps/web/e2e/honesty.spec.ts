import {expect, test, type Locator, type Page} from "@playwright/test";

// What a row says about itself has to be true: a first row is a "leading story" only when its title names the
// place, a story mapped far from the centre is not set as the lead, and a title in a script its language tag
// cannot be written in says so. All of it runs on invented headlines (fixtures/reader-scripts and
// fixtures/script-conflict), which GDELT maps to 20° N, 30° E, a point no catalogued city is near.
async function open(page: Page, fixture: string, view: string) {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  const pointer = new URL(`./fixtures/${fixture}/now.json`, import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({path: pointer.pathname}));
  await page.goto(view);
  const plate = page.getByRole("complementary", {name: "In the Lens"});
  await expect(plate.locator("li > a").first()).toBeVisible();
  return plate;
}

const titleOf = (row: Locator) => row.locator("a[lang]").first();
const fontSize = (title: Locator) => title.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
const width = (row: Locator) => row.evaluate(el => el.getBoundingClientRect().width);

test("with no city named near the centre the first row is a mention, not a leading story", async ({page}) => {
  const plate = await open(page, "reader-scripts", "/?ll=20,30");
  await expect(plate.getByText("Mapped mentions", {exact: true})).toHaveCount(1);
  await expect(plate.getByText("Leading story")).toHaveCount(0);
  const rows = plate.locator("li:has(> a[lang])");
  await expect(rows.first()).not.toHaveAttribute("data-remote-mention", /.*/);
  // A mention about here is still given the lead's room: the label is the honest part.
  expect(await fontSize(titleOf(rows.first()))).toBeGreaterThan(await fontSize(titleOf(rows.nth(1))));
  // Every title is in the script its feed names, so none gets a script-only label.
  await expect(plate.getByTitle("The title shows this script. Its language is unconfirmed.")).toHaveCount(0);
});

test("a mention mapped far from the centre is not set as the lead", async ({page}) => {
  // 1.5° of longitude at 20° N is about 157 km from the story's point, beyond the 150 km a lead may be from here.
  const plate = await open(page, "reader-scripts", "/?ll=20,31.5&r=400");
  await expect(plate.getByText("Mapped mentions", {exact: true})).toHaveCount(1);
  await expect(plate.getByText("Leading story")).toHaveCount(0);
  const rows = plate.locator("li:has(> a[lang])");
  await expect(rows.first()).toHaveAttribute("data-remote-mention", "true");
  await expect(rows.first().getByRole("button", {name: /Map mention · ≈15\d km\. Show on map/})).toBeVisible();
  expect(await fontSize(titleOf(rows.first()))).toBe(await fontSize(titleOf(rows.nth(1))));
  // It does not span the newspaper's columns either: the first row is as wide as the second.
  expect(Math.abs(await width(rows.first()) - await width(rows.nth(1)))).toBeLessThan(2);
});

test("a title in another script says so instead of wearing the feed's language", async ({page}) => {
  const plate = await open(page, "script-conflict", "/?ll=20,30");
  const arabic = plate.locator('li:has(> a[lang="und-Arab"])');
  await expect(arabic).toHaveCount(1);
  await expect(arabic.locator("a")).toHaveAttribute("dir", "rtl");
  await expect(arabic.locator("a bdi")).toContainText("البلدة");
  await expect(arabic.getByText("Arabic script", {exact: true})).toHaveAttribute("title", "The title shows this script. Its language is unconfirmed.");
  // The English headline and the Serbian one in Latin script (a language written in both) keep their tags.
  await expect(plate.locator('li:has(> a[lang="en"])')).toHaveCount(1);
  await expect(plate.locator('li:has(> a[lang="sr"])')).toHaveCount(1);
  await expect(plate.getByText(/ script$/)).toHaveCount(1);
});
