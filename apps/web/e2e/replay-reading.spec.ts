// Replay keeps an hour's rows until the next hour is ready, new data waits while someone reads,
// and a saved view says when it is gone. These check the three together.
import {createHash} from "node:crypto";
import {expect, test, type Page} from "@playwright/test";
import {ORIGIN} from "./support";

const list = (page: Page) => page.getByRole("region", {name:"Headlines from this area"});
const rows = (page: Page) => list(page).locator("li:has(> a)");

/** The moving list as two collected hours: 60 headlines at 00:00, and the late ones at 01:00. */
async function serveTwoHours(page: Page) {
  const read = async (key: string) => (await page.request.get(`${ORIGIN}/data/${key}`)).json();
  const serve = async (doc: unknown) => {
    const body = JSON.stringify(doc);
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 32);
    const key = `live/dt=2026-11-30/manifest/${hash}.json`;
    await page.route("**/data/" + key, route => route.fulfill({contentType:"application/json", body}));
    return {key, hash};
  };
  const pointer = await read("moving-list/next.json"), manifest = await read(pointer.manifest);
  const collected = await read(manifest.hour), late = collected.hours[1];
  expect(late.stamps.english).toEqual(["2026-11-30T00:15:00Z"]);
  const stamp = "2026-11-30T01:00:00Z";
  late.hour = collected.cut = manifest.written_at = pointer.written_at = stamp;
  late.stamps.english = [stamp];
  pointer.streams.english = {stamp, listed_at:stamp};
  manifest.hour = (await serve(collected)).key;
  const {key, hash} = await serve(manifest);
  pointer.manifest = key;
  await page.route("**/data/now.json", route => route.fulfill({json:pointer}));
  return {pass:"2026-11-30." + hash, latePoints:late.points.key as string};
}
async function nextHour(page: Page) {
  await page.getByRole("button", {name:"Timeline", exact:true}).click();
  await page.getByRole("button", {name:"Next hour", exact:true}).click();
  await expect(page).toHaveURL(/at=2026-11-30T01/);
}

test("a reader partway down who picks another hour gets that hour, not an offer of it", async ({page, isMobile}) => {
  await serveTwoHours(page);
  await page.goto("/?ll=20,30&at=2026-11-30T00&span=1" + (isMobile ? "&drawer=full" : ""));
  await expect(rows(page)).toHaveCount(50);
  await rows(page).nth(39).evaluate(el => el.scrollIntoView({block:"center"}));
  await nextHour(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText("Synthetic late dispatch");
  await expect(list(page).getByRole("button", {name:/new reports? here/})).toHaveCount(0);
});

test("a deleted hour of a saved view does not leave the last hour's headlines under its name", async ({page}) => {
  const {pass, latePoints} = await serveTwoHours(page);
  await page.route("**/data/" + latePoints, route => route.fulfill({status:404, body:""}));
  await page.goto(`/?ll=20,30&at=2026-11-30T00&span=1&pass=${pass}`);
  await expect(rows(page).first()).toBeAttached();
  await nextHour(page);
  await expect(page.getByRole("complementary", {name:"News from this area"}).getByText("This saved view is no longer available.")).toBeVisible();
  await expect(page.getByRole("link", {name:/^Synthetic dispatch number/})).toHaveCount(0);
  await expect(page.getByRole("button", {name:"See the latest", exact:true})).toBeVisible();
});
