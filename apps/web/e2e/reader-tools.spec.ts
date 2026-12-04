import {expect,test} from "@playwright/test";

test("a reader can search, clear a topic, share the view and restore keyboard focus", async ({page}) => {
  await page.goto("/?ll=20,30");
  const search = page.getByRole("button",{name:"Search",exact:true});
  await search.click();
  const field = page.getByRole("searchbox");
  await expect(field).toBeFocused();
  await field.fill("Synthetic city");
  await field.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/q=Synthetic\+city/);
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const link = await page.getByRole("textbox",{name:"View link"}).inputValue();
  expect(new URL(link).searchParams.get("q")).toBe("Synthetic city");
  expect(new URL(link).searchParams.get("ll")).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button",{name:"Share",exact:true})).toBeFocused();
  await page.getByRole("button",{name:"Clear topic"}).click();
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
});

test("a place search moves the camera and the timeline updates the shared URL", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("Tokyo");
  await page.getByRole("button",{name:/Tokyo, Japan/}).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toMatch(/^35\./);
  await page.getByRole("button",{name:"Timeline",exact:true}).click();
  await page.getByRole("combobox",{name:"Coverage window"}).selectOption("6");
  await expect(page).toHaveURL(/span=6/);
  await page.getByRole("button",{name:"Latest edition"}).click();
  await expect.poll(() => new URL(page.url()).searchParams.has("span")).toBe(false);
});

test("worldwide topic search opens a mapped story outside the current ring", async ({page}) => {
  await page.goto("/?ll=-35,140");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("dispatch");
  await page.getByRole("button",{name:"Search worldwide"}).click();
  const results = page.getByRole("region",{name:"Worldwide headlines"});
  await expect(results.getByRole("link",{name:"Synthetic city dispatch"})).toHaveAttribute("href",/^https:\/\/.*\.example\//);
  await results.getByRole("button",{name:"Explore this location"}).click();
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("ll")?.split(",")[0])).toBeCloseTo(20,2);
  await expect(page.getByRole("complementary",{name:"Headline at this point"})
    .getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});

test("shared links reopen the same edition and pinned story without consulting the live pointer", async ({page}) => {
  await page.goto("/?ll=20,30");
  await page.getByRole("button",{name:/Show on map/}).first().click();
  await expect(page.getByRole("complementary",{name:"Headline at this point"})).toBeVisible();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const url = new URL(await page.getByRole("textbox",{name:"View link"}).inputValue());
  expect(url.searchParams.get("edition")).toMatch(/^[a-f0-9]{32}$/);
  expect(url.searchParams.get("story")).toMatch(/^\d+\.\d+$/);
  await page.route("**/data/now.json",route => route.abort());
  await page.goto(url.href);
  await expect(page.getByRole("complementary",{name:"Headline at this point"}).getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});

test("a newly selected city never inherits headlines from the previous location", async ({page}) => {
  await page.goto("/?ll=20,30");
  const original = page.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(original).toBeVisible();
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("London");
  await page.getByRole("button",{name:/London, United Kingdom/}).first().click();
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toMatch(/^51\./);
  await expect(original).toHaveCount(0, {timeout:500});
});

test("a live feed without a search index shares its immutable published pass", async ({page}) => {
  await page.route("**/data/now.json",async route => {
    const response = await route.fetch();
    const pointer = await response.json();
    delete pointer.reader_search;
    await route.fulfill({json:pointer});
  });
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const url = new URL(await page.getByRole("textbox",{name:"View link"}).inputValue());
  expect(url.searchParams.get("pass")).toMatch(/^\d{4}-\d{2}-\d{2}\.[a-f0-9]{32}$/);
  await page.route("**/data/now.json",route => route.abort());
  await page.goto(url.href);
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});
