import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("an empty partial page clears the prior language and resumes into matching rows", async ({page}) => {
  const feed = new URL("./fixtures/lens-feed/", import.meta.url);
  const fixture = new URL("./fixtures/sparse-language/", import.meta.url);
  const pointer = JSON.parse(await readFile(new URL("now.json",feed),"utf8"));
  const first = JSON.parse(await readFile(new URL(pointer.manifest,feed),"utf8"));
  const folder = "live/dt=2026-11-29/";
  const key = (group: string, digest: string, ext: string) => folder + group + "/" + digest.repeat(32) + "." + ext;
  const hourHead = key("manifest","a","json"), pointKey = key("hour","b","arrow");
  const indexKey = key("hour","c","json"), titleKey = key("hour","d","arrow");
  const points = await readFile(new URL("points.arrow",fixture));
  const titles = await readFile(new URL("titles.arrow",fixture));
  const segments = JSON.parse(await readFile(new URL("segments.json",fixture),"utf8"));
  // Valid JSON whitespace consumes all but one byte of the first Arabic step.
  const index = JSON.stringify({v:1,cells:{"31":{key:titleKey,bytes:titles.length,rows:3}},country:null})
    .padEnd(249_999," ");
  const hour = {hour:"2026-11-29T23:00:00Z",stamps:{translated:["2026-11-29T23:45:00Z"]},
    points:{key:pointKey,bytes:points.length,rows:3,segments},titles:{key:indexKey,bytes:index.length,rows:0}};
  const ranges: string[] = [];
  await page.route("**/data/live/**", async route => {
    const path = new URL(route.request().url()).pathname.slice("/data/".length);
    if (path === pointer.manifest) return route.fulfill({json:{...first,hour:hourHead}});
    if (path === hourHead) return route.fulfill({json:{v:1,hours:[hour]}});
    if (path === indexKey) return route.fulfill({body:index,contentType:"application/json"});
    if (path === pointKey) return route.fulfill({body:points,contentType:"application/octet-stream"});
    if (path !== titleKey) return route.continue();
    const range = route.request().headers()["range"] ?? "";
    ranges.push(range);
    const parts = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!parts) return route.abort();
    const start = Number(parts[1]), end = Number(parts[2]);
    return route.fulfill({status:206,headers:{"Content-Range":`bytes ${start}-${end}/${titles.length}`},
      body:titles.subarray(start,end+1)});
  });
  await page.goto("/");
  const region = page.getByRole("region",{name:"Headlines from this area"});
  await expect(region.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible({timeout:15_000});
  await page.keyboard.press("2");
  await expect(region).toHaveAttribute("data-language","ar");
  await expect(region.getByRole("status")).toHaveText("No headlines found here yet.");
  await expect(region.locator("li a")).toHaveCount(0);
  await region.getByRole("button",{name:"Show older headlines"}).click();
  await expect(region.getByRole("link",{name:"تقرير تجريبي"})).toHaveAttribute("lang","ar");
  const title = region.getByRole("link", {name:"تقرير تجريبي"}).and(region.locator("li > a"));
  await expect(title).toHaveAttribute("dir", "rtl");
  const copies = region.getByRole("button",{name:"2 outlets",exact:true});
  await copies.click();
  const terms = region.getByRole("term");
  await expect(terms).toHaveText(["arabic.example", "ثان.example"]);
  await expect(terms.nth(1).locator("bdi")).toHaveText("ثان.example");
  const firstOutlet = region.getByRole("definition").first();
  await expect(firstOutlet).toContainText("ran it 2 times · first at");
  await expect(firstOutlet.locator("time")).toHaveAttribute("datetime", "2026-11-29T23:38:00.000Z");
  await expect(title).toHaveCount(1);
  const originals = copies.locator("..").getByRole("link",{name:"تقرير تجريبي",exact:true});
  await expect(originals).toHaveCount(2);
  for (const original of await originals.all()) {
    await expect(original).toHaveAttribute("lang","ar");
    await expect(original).toHaveAttribute("dir","rtl");
  }
  await page.keyboard.press("1");
  await expect(region).toHaveAttribute("data-language", "en");
  await expect(region.getByRole("term")).toHaveCount(0);
  await expect(region.locator("li button[aria-expanded=true]")).toHaveCount(0);
  expect(ranges).toEqual(["bytes=0-0", `bytes=1-${titles.length-1}`]);
});

test("an empty ring offers the nearest mapped report and Back restores the empty place", async ({page}) => {
  await page.goto("/?ll=-35,140&r=32");
  const nearby = page.getByRole("button", {name:/Go to the nearest report/});
  await expect(nearby).toBeVisible();
  await nearby.click();
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
  await page.goBack();
  await expect(nearby).toBeVisible();
  expect(new URL(page.url()).searchParams.get("ll")).toBe("-35,140");
});
