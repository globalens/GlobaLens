import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const route of ["/cost"]) {
  test(`${route} shows the job's report, including missing and zero charges`, async ({ page }) => {
    await page.goto(route);
    const summary = page.getByRole("definition").filter({ hasText: /^\$5\.35$/ });
    await expect(summary).toHaveCount(2);
    await expect(page.getByText("Spent so far, as far as known")).toBeVisible();
    await expect(page.getByText("800,000 of 1,000,000 requests")).toBeVisible();
    await expect(page.getByText("At least 80% used", { exact: false })).toBeVisible();
    await expect(page.getByText("$0.00", { exact: true })).toBeVisible();
    await expect(page.getByText("Not known yet", { exact: true })).toBeVisible();
    await expect(page.getByText("$0.76", { exact: true })).toBeVisible();
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("an unavailable or malformed public report never renders a zero total, and a later visit shows the figures", async ({ page }) => {
  await page.route("**/data/cost.json", r => r.fulfill({ contentType: "application/json", body: '{"private":"unrecognized"}' }));
  await page.goto("/cost");
  await expect(page.getByText("There are no cost figures to show at the moment. Please look again later.")).toBeVisible();
  await expect(page.getByText("$0.00", { exact: true })).toHaveCount(0);
  await page.unroute("**/data/cost.json");
  // One calm sentence, no button that could only fail again, and no note about figures that are not there.
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByText(/^Not counted:/)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Spent so far, as far as known")).toBeVisible();
});
