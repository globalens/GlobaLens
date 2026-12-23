import {expect, test, type Page} from "@playwright/test";
import {readableKm} from "../src/globe/geometry";
import {withoutWebGL2} from "./support";

async function share(page: Page) {
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const url = new URL(await page.getByRole("textbox",{name:"View link"}).inputValue());
  await page.keyboard.press("Escape");
  return url;
}

test("a laptop share keeps its aperture, headline group and off-centre pin on a phone", async ({page}, info) => {
  test.skip(info.project.name === "phone", "this test sets both viewport sizes");
  await page.setViewportSize({width:1440,height:900});
  await page.goto("/?ll=20,30&z=5");
  // Get the real fixture link for this pin and immutable edition before testing an off-centre view.
  await page.getByRole("button",{name:/Show on map/}).first().click();
  const pin = page.getByRole("complementary",{name:"Placed using GDELT data"}).getByRole("link",{name:"Synthetic city dispatch"});
  await expect(pin).toBeVisible();
  const edition = await share(page);
  expect(edition.searchParams.get("story")).toMatch(/^\d+\.\d+$/);
  expect(edition.searchParams.get("edition")).toMatch(/^[a-f0-9]{32}$/);
  edition.searchParams.set("ll","20,28.1");
  edition.searchParams.set("r","222");
  await page.route("**/data/now.json", route => route.abort());
  await page.goto(edition.href);
  const centre = page.getByLabel("Middle of the ring");
  const radius = page.getByLabel("Reach of the ring");
  const newspaper = page.getByRole("complementary",{name:"News from this area"});
  const headline = newspaper.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(pin).toBeVisible();
  await expect(centre).toHaveText(/20\.00° N\s+28\.10° E/);
  await expect(headline).toHaveCount(1);
  await expect(newspaper.getByRole("button",{name:"2 outlets",exact:true})).toBeVisible();
  const laptop = await share(page);
  expect(Number(laptop.searchParams.get("r"))).toBeCloseTo(222, 1);

  await page.setViewportSize({width:390,height:844});
  await page.goto(laptop.href);
  await expect(pin).toBeVisible();
  await expect(centre).toHaveText(/20\.00° N\s+28\.10° E/);
  await expect(radius).toHaveText("within 220 km");
  await expect(newspaper.getByText(/^News within 220 km of$/)).toBeVisible();
  await expect(headline).toHaveCount(1);
  await expect(newspaper.getByRole("button",{name:"2 outlets",exact:true})).toBeVisible();
  const phone = await share(page);
  expect(Number(phone.searchParams.get("r"))).toBeCloseTo(Number(laptop.searchParams.get("r")), 1);
  expect(phone.searchParams.get("z")).not.toBe(laptop.searchParams.get("z"));
  expect(phone.searchParams.get("story")).toBe(laptop.searchParams.get("story"));

  await page.getByRole("button",{name:"Zoom in",exact:true}).click();
  const zoomedRadius = () => Number(new URL(page.url()).searchParams.get("r"));
  await expect.poll(zoomedRadius).toBeLessThan(198);
  await expect(headline).toHaveCount(0);
  const zoomed = zoomedRadius();
  await page.evaluate(url => {
    history.pushState({}, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, laptop.href);
  await expect(radius).toHaveText("within 220 km");
  await expect(headline).toHaveCount(1);
  await page.goBack();
  await expect(radius).toHaveText(`within ${readableKm(zoomed)} km`);
  await expect(headline).toHaveCount(0);
});

test("a static reader uses the shared radius to select nearby headlines", async ({page}) => {
  await withoutWebGL2(page);
  await page.goto("/?ll=20,28.1&z=5&r=222");
  await expect(page.getByText("Showing reports that mention places within 220 km of the shared coordinates.")).toBeVisible();
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});

test("the radius reads as a round number while the shared link keeps the exact one", async ({page}) => {
  await page.goto("/?ll=20,30&r=2516.4");
  await expect(page.getByLabel("Reach of the ring")).toHaveText("within 2,500 km");
  await expect(page.getByText(/^News within 2,500 km of$/)).toBeVisible();
  expect(Number((await share(page)).searchParams.get("r"))).toBeCloseTo(2516.4, 1);
});
