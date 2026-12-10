import {expect, test} from "@playwright/test";

test("the ring counts the selected reports and times actual camera turns", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-11-30T00:03:00Z"));
  const fixture = new URL("./fixtures/reader-scripts/now.json", import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({path:fixture.pathname}));
  await page.goto("/?ll=20,30&r=150");
  const meter = page.getByRole("region", {name:"Lens readout"});
  await expect(meter).toContainText("6 city-tagged reports");
  await expect(meter).toContainText("6 outlets");
  await expect(meter).toContainText("6 languages");
  await expect(meter).toContainText("6 stories loaded");
  await page.keyboard.press("Shift+P");
  const perf = page.getByRole("region", {name:"Lens timing"});
  await expect(perf).toContainText("Camera sample to count update");
  await page.keyboard.press("Shift+P");
  await expect(perf).toBeHidden();
  const filter = page.getByRole("combobox",{name:"Source language"});
  await filter.selectOption("en");
  await expect(meter).toContainText("1 city-tagged report");
  await expect(meter).toContainText("1 outlet · 1 language");
  await expect(meter).toContainText("1 story loaded");
  await filter.selectOption("");
  await expect(meter).toContainText("6 stories loaded");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await globe.focus();
  await globe.press("Shift+P");
  await expect(perf).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", {rate:6});
  try {
    let empty = false;
    for (let i = 0; i < 24; i++) {
      await globe.press(i % 8 < 4 ? "Shift+ArrowRight" : "Shift+ArrowLeft");
      await expect.poll(() => perf.getAttribute("data-samples").then(Number)).toBeGreaterThan(i);
      empty ||= (await meter.innerText()).includes("0 city-tagged reports");
    }
    expect(empty).toBe(true);
    expect(Number(await perf.getAttribute("data-p95"))).toBeLessThan(16);
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", {rate:1});
  }
  await globe.press("Shift+P");
  await expect(perf).toBeHidden();
});
