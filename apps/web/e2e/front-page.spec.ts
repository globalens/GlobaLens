import {execFileSync} from "node:child_process";
import {expect, test} from "@playwright/test";

// This suite runs only against the locally generated synthetic day in serve-map.ts.
// Cropping to the newspaper keeps GPU map differences out of the font and layout check.
test("the synthetic newspaper fits the reader in visual and keyboard order", async ({page}, info) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  // What a browser can translate depends on its version. Without a translator every browser shows the same page.
  await page.addInitScript(() => { Reflect.deleteProperty(window, "Translator"); });
  const pointer = new URL("./fixtures/reader-scripts/now.json", import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({path: pointer.pathname}));
  await page.goto("/?ll=20,30");
  const plate = page.getByRole("complementary", {name: "In the Lens"});
  const headline = plate.locator("li > a").first();
  await expect(headline).toBeVisible();
  await expect(headline).toHaveAttribute("lang", "en");
  await expect(page.getByRole("region", {name: "Interactive globe"})).toBeVisible();
  await expect(plate.getByText("Fixture region, Fixture country")).toBeVisible();
  await expect(plate.getByRole("button", {name: "Map mention · <1 km. Show on map"}).first()).toContainText("Map mention · <1 km");
  for (const [tag, dir] of [["ar","rtl"],["he","rtl"],["hi","ltr"],["ja","ltr"],["th","ltr"],["en","ltr"]] as const) {
    await expect(plate.locator(`li a[lang="${tag}"]`)).toHaveAttribute("dir", dir);
  }
  await page.evaluate(() => document.fonts.ready);
  // Linux renders native fonts and controls differently from macOS.
  let platformSuffix = process.platform === "linux" ? "-linux" : "";
  // Japanese titles use the system face. Minimal Linux runners have no Japanese font.
  if (process.platform === "linux" && info.project.name === "phone" &&
      !execFileSync("fc-list", [":lang=ja", "family"], {encoding:"utf8"}).trim()) {
    platformSuffix = "-linux-no-ja";
  }
  // Temporary: CI keeps no files, so print what its browser draws. Synthetic titles only.
  const print = async (name:string) => {
    if (!process.env["CI"]) return;
    const data = (await plate.screenshot({scale:"css", animations:"disabled"})).toString("base64");
    for (let i = 0; i * 4000 < data.length; i++) console.log(`PICTURE ${name} ${i} ${data.slice(i * 4000, (i + 1) * 4000)}`);
  };
  await print(`synthetic-reader-${info.project.name}${platformSuffix}.png`);
  await expect.soft(plate).toHaveScreenshot(`synthetic-reader-${info.project.name}${platformSuffix}.png`, {
    scale: "css", animations: "disabled", threshold: 0.22, maxDiffPixelRatio: 0.013,
  });
  if (info.project.name === "phone") {
    const more = plate.getByRole("button", {name: "Show more of the list"});
    await more.press("Enter");
    await more.press("Space");
    await expect(plate.getByRole("button", {name: "Show less of the list"})).toBeFocused();
    await plate.getByRole("combobox").focus();
    await print(`synthetic-reader-expanded${platformSuffix}.png`);
    await expect.soft(plate).toHaveScreenshot(`synthetic-reader-expanded${platformSuffix}.png`, {scale:"css", animations:"disabled", threshold:0.22, maxDiffPixelRatio:0.013});
  }
  const filter = plate.getByRole("combobox", {name: "Source language"});
  await filter.focus();
  await page.keyboard.press("Tab");
  if (await plate.getByRole("group", {name:"In the Lens", exact:true}).evaluate(el => document.activeElement === el))
    await page.keyboard.press("Tab");
  await expect(headline).toBeFocused();
  expect(await plate.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
