import { expect, test } from "@playwright/test";

test("a static story 404 opens the globe and an ordinary missing page stays a 404", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("A local hosting origin is required");
  const origin = new URL(baseURL).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const story = "/story/synthetic-story/";
  const incoming = page.waitForResponse(response =>
    response.request().isNavigationRequest() && new URL(response.url()).pathname === story);
  await page.goto(story);
  expect((await incoming).status()).toBe(404);
  await expect(page).toHaveURL(new URL("/?story=synthetic-story", origin).href);
  await expect.poll(() => page.locator("#gl-first-paint").evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect((await page.goto("/unmapped-route"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", {name: "Back to the globe"})).toHaveAttribute("href", "/");
  await expect(page).toHaveURL(new URL("/unmapped-route", origin).href);
});
