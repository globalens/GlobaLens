import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("open source credits from the globe and read the privacy data map", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sources", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sources and attributions");
  await expect(page.getByText("OpenFreeMap © OpenMapTiles Data from OpenStreetMap", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "GDELT Terms of Use" })).toHaveAttribute("href", "https://www.gdeltproject.org/about.html");
  await page.getByRole("link", { name: "Privacy", exact: true }).click();
  await expect(page.getByText(/finds places and headlines in your browser, and does not send the words you type/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "The detailed map" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Read OpenFreeMap’s privacy policy" })).toHaveAttribute("href", "https://openfreemap.org/privacy/");
  await expect(page.getByRole("link", { name: "GlobaLens, the globe" })).toHaveAttribute("href", "/");
});

const pages = [
  { route: "/attributions", heading: "Sources and attributions" },
  { route: "/privacy", heading: "Privacy" },
];

test.describe("direct navigation with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });
  for (const { route, heading } of pages) {
    test(route, async ({ page, context, baseURL }) => {
      const external: string[] = [];
      page.on("request", request => {
        if (new URL(request.url()).origin !== baseURL) external.push(new URL(request.url()).origin);
      });
      const response = await page.goto(route);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      expect(external).toEqual([]);
      expect(await context.cookies()).toEqual([]);
    });
  }
});

for (const { route } of pages) {
  test(`${route} passes the serious accessibility checks`, async ({ page }) => {
    await page.goto(route);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.filter(issue => ["serious", "critical"].includes(issue.impact ?? ""))).toEqual([]);
  });
}
