import {expect, test} from "@playwright/test";
import {serveEmptyDetailTiles} from "./support";

test("an ultrawide reader and its map share the full height and keep the aperture on resize", async ({page}, info) => {
  test.skip(info.project.name !== "desktop");
  await serveEmptyDetailTiles(page);
  await page.setViewportSize({width:2560, height:1080});
  await page.goto("/?ll=20,30&r=150");
  const paper = page.getByRole("complementary", {name:"News from this area"});
  const map = page.getByRole("region", {name:"Interactive globe"});
  const radius = page.getByLabel("Reach of the ring");
  await expect(radius).toContainText("150 km");
  const bounds = await paper.boundingBox(), globe = await map.boundingBox();
  if (!bounds || !globe) throw new Error("The map and newspaper must both be visible");
  expect(bounds.height).toBeGreaterThan(900);
  expect(globe.height).toBeGreaterThan(900);
  expect(Math.abs(globe.x + globe.width - bounds.x)).toBeLessThan(3);
  expect(bounds.width).toBeGreaterThan(850);
  await page.setViewportSize({width:1280, height:900});
  await expect(radius).toContainText("150 km");
  await expect.poll(async () => (await paper.boundingBox())?.width).toBe(1280);
});
