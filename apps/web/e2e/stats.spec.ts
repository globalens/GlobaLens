import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const fixture = new URL(
  "../../../tests/fixtures/stats/operations.json",
  import.meta.url,
);

test("stats shows the dated stream denominators, measured lags and completed-pass activity", async ({
  page,
}) => {
  await page.goto("/stats");
  const feed = page.getByRole("region", { name: "Feed performance" });
  await expect(feed.getByText("26 Nov 2026, 00:00 UTC")).toBeVisible();
  await expect(feed.getByText("26 Nov 2026, 01:00 UTC")).toBeVisible();
  const coverage = feed.getByRole("table", { name: "Interval coverage" });
  const fast = coverage.getByRole("row", {
    name: /Published within 30 minutes/,
  });
  await expect(fast.getByRole("cell").nth(0)).toContainText("33.3%");
  await expect(fast.getByRole("cell").nth(1)).toContainText("0%");
  const lag = feed.getByRole("table", { name: "Observed publication lag" });
  await expect(lag.getByRole("row", { name: /95th percentile/ })).toContainText(
    "6 min",
  );
  await expect(lag.getByRole("row", { name: /Median/ })).toContainText(
    "No sample",
  );
  await expect(feed.getByText("224", { exact: true })).toBeVisible();
  await expect(page.getByText("Known subtotal")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter(
      (issue) => issue.impact === "critical" || issue.impact === "serious",
    ),
  ).toEqual([]);
});

test("an all-gap stream and unmeasured publisher stay distinct from measured zero", async ({
  page,
}) => {
  const stats = JSON.parse(readFileSync(fixture, "utf8"));
  Object.assign(stats.streams.translated, { expected: 0, known_gaps: 4 });
  Object.assign(stats.publisher, {
    measured_passes: 0,
    puts: null,
    bytes: null,
  });
  await page.route("**/data/stats.json", (route) =>
    route.fulfill({ json: stats }),
  );
  await page.goto("/stats");
  await expect(page.getByText(/ledger report \(v1\) excludes recorded gaps/)).toBeVisible();
  const row = page.getByRole("row", { name: /Published within 30 minutes/ });
  await expect(row.getByRole("cell").nth(1)).toHaveText(
    "No expected intervals",
  );
  await expect(page.getByText("Unmeasured", { exact: true })).toHaveCount(2);
});

test("a near-99% v1 grid shows the translated miss alongside its actual count", async ({ page }) => {
  const stats = JSON.parse(readFileSync(fixture, "utf8"));
  Object.assign(stats, { start: "2026-11-16T00:00:00Z", end: "2026-11-23T00:00:00Z" });
  for (const [stream, onTime] of [["english", 666], ["translated", 665]] as const)
    Object.assign(stats.streams[stream], {
      expected: 672, known_gaps: 0, published: onTime, grid_30m: onTime, complete_24h: onTime,
    });
  await page.route("**/data/stats.json", (route) => route.fulfill({ json: stats }));
  await page.goto("/stats");
  const row = page.getByRole("row", { name: /Published within 30 minutes/ });
  await expect(row.getByRole("cell").nth(0)).toContainText("99.1%");
  const translated = row.getByRole("cell").nth(1);
  await expect(translated).toContainText("98.958%");
  await expect(translated).toContainText("665 / 672");
});

test("a malformed feed report can recover while the cost report stays visible", async ({
  page,
}) => {
  await page.route("**/data/stats.json", (route) =>
    route.fulfill({ json: { v: 1 } }),
  );
  await page.goto("/stats");
  await expect(
    page.getByText("Feed statistics are unavailable."),
  ).toBeVisible();
  await expect(page.getByText("Known subtotal")).toBeVisible();
  await page.unroute("**/data/stats.json");
  await page.getByRole("button", { name: "Retry feed statistics" }).click();
  await expect(
    page.getByRole("table", { name: "Interval coverage" }),
  ).toBeVisible();
});

test("feed measurements remain readable when cost evidence fails", async ({
  page,
}) => {
  await page.route("**/data/cost.json", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.goto("/stats");
  await expect(page.getByText("The cost report is unavailable.")).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Observed publication lag" }),
  ).toBeVisible();
});
