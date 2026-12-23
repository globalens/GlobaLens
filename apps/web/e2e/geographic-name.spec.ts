import { expect, test } from "@playwright/test";
import { withoutWebGL2 } from "./support";

for (const staticGlobe of [false, true]) {
  test(`a shared ocean view has its geographic name on the ${staticGlobe ? "static" : "interactive"} globe`, async ({page}) => {
    if (staticGlobe) await withoutWebGL2(page);
    await page.goto("/?ll=-28,-144");
    await expect(page.getByRole("heading", {name:"South Pacific Ocean"})).toBeVisible();
    await page.goto("/?ll=15,65");
    await expect(page.getByRole("heading", {name:"Arabian Sea"})).toBeVisible();
  });
}

test("a small ring has the name of a town inside it, or of the point where it stands", async ({page}) => {
  // San Francisco lies 24 km from this point, outside the ring. San Mateo lies in it.
  await page.goto("/?ll=37.57,-122.3&r=13");
  await expect(page.getByRole("heading", {name:"San Mateo, United States"})).toBeVisible();
  await expect(page.getByText("News within 13 km of", {exact:true})).toBeVisible();
  await page.goto("/?ll=37.6,-122.42&r=5");
  await expect(page.getByRole("heading", {name:"19 km south of San Francisco, United States"})).toBeVisible();
  await expect(page.getByText("News within 5 km of a point", {exact:true})).toBeVisible();
});

test("a missing name tile leaves an honest geographic reference", async ({page}) => {
  await withoutWebGL2(page);
  await page.route("**/geographic-names/*.json", route => route.abort());
  await page.goto("/?ll=-28,-144");
  await expect(page.getByRole("heading", {name:/^[\d,]+ km [a-z-]+ of /})).toBeVisible();
});
