import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

const root = new URL("./fixtures/lens-feed/", import.meta.url);

test("settling shows linked city titles and leaves country titles behind their group", async ({page, context}) => {
  await page.route("**/data/now.json", route => route.fulfill({path: new URL("now.json", root).pathname}));
  const reads: string[] = [];
  await page.route("**/data/live/**", async route => {
    const key = new URL(route.request().url()).pathname.split("/data/")[1];
    if (!key || !/^live\/dt=[\d-]+\/(manifest|shards|titles)\/[a-f0-9]{32}\.(json|arrow)$/.test(key)) {
      return route.abort();
    }
    reads.push(key);
    await route.fulfill({body:await readFile(new URL(key, root)),contentType:key.endsWith(".json")?"application/json":"application/octet-stream"});
  });
  // No source site receives a request. Check a real click by intercepting the new page's navigation.
  let opened = false;
  await context.route("https://*.example/example/*", route => {
    opened = true;
    return route.abort();
  });
  await page.goto("/");
  const list = page.getByRole("region",{name:"Headlines in the Lens"});
  const title = list.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(title).toHaveCount(1);
  await expect(title).toHaveAttribute("lang","en");
  await expect(title).toHaveAttribute("dir","ltr");
  await expect(list.getByText("+1 copy · 2 outlets")).toBeVisible();
  await expect(list.getByText("Synthetic country dispatch")).toHaveCount(0);
  const before = reads.filter(p=>p.includes("/titles/")).length;
  await list.getByRole("button",{name:/Country-level coverage.*XX/}).click();
  await expect(list.getByRole("link",{name:"Synthetic country dispatch"})).toBeVisible();
  expect(reads.filter(p=>p.includes("/titles/")).length).toBe(before + 1);
  await title.click();
  await expect.poll(()=>opened).toBe(true);
});
