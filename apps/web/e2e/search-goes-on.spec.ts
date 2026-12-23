// At the end of the ring's own list, a search goes on with the headlines of the whole world.
import AxeBuilder from "@axe-core/playwright";
import {expect,test,type Page} from "@playwright/test";

// The page offers countries around the first place, and none around the second, which is at sea.
const HOME = "/?ll=20,30&q=dispatch", SEA = "/?ll=-35,140&q=dispatch";
const wire = (longitude:number, latitude:number) => {
  const [x,y] = [longitude * Math.PI / 180, latitude * Math.PI / 180];
  return [Math.cos(y) * Math.cos(x), Math.cos(y) * Math.sin(x), Math.sin(y)].map(n => Math.round(n * 32767));
};
const square = (longitude:number, latitude:number) => Math.floor(latitude + 90) * 360 + Math.floor(longitude + 180);
type Row = [title:string, language:number, hash:string, place:number[] | number, reports:unknown[][]];
const row = (title:string, place:number[] | number, key:number):Row => [title,0,title,place,[[1_995_540,key,29_933_000,`outlet${key}.example`,`https://outlet${key}.example/${key}`]]];
const letters = (i:number) => `${"abcdefghij"[i % 10]}${"klmnopqrst"[Math.floor(i / 10)]}`;
/** The city and the country that the day's own files have. */
const city:Row = ["Synthetic city dispatch",0,"0c9c1488d518ab04",[26666,15395,11207],[[1_995_552,2,29_933_280,"second.example","https://second.example/example/2"]]];
const country:Row = ["Synthetic country dispatch",0,"01c4a17ab0b701d3",0,[[1_995_552,3,29_933_280,"third.example","https://third.example/example/3"]]];

/** An index with these headlines in the ring, and those elsewhere, which are newer. The ring's own are all in
 * the first file, so what it gives back can hold up or break the files that only the world needs. */
async function day(page:Page, here:Row[], elsewhere:Row[], country:Row[] = [], [ours,theirs] = [square(30,20),square(140,-35)]) {
  const rows = [...here,...elsewhere,...country];
  const order = [...rows.keys()].map(i => (i + here.length) % rows.length);
  const files = {broken:false, wait:0};
  await page.route("**/reader-search/v3/*/places.json", route => route.fulfill({json:{v:3,chunk:here.length,parts:1,
    squares:[[ours,here.length],[theirs,elsewhere.length]].filter(([,count]) => count).flat(),areas:[[1,"XX",country.length,null]]}}));
  await page.route("**/reader-search/v3/*/terms-0.json", route => route.fulfill({json:{dispatch:order}}));
  await page.route("**/reader-search/v3/*/rows-*.json", async route => {
    const file = Number(/rows-(\d+)/.exec(route.request().url())?.[1]);
    if (file && files.broken) return route.abort();
    if (file && files.wait) await new Promise(resolve => { setTimeout(resolve,files.wait); });
    return route.fulfill({json:rows.slice(file * here.length,(file + 1) * here.length)});
  });
  return files;
}
/** Searches from a page that offers its countries already, so that a test can see them go. */
async function search(page:Page) {
  await page.goto("/?ll=20,30");
  await expect(list(page).getByRole("button", {name:/^Country/}).first()).toBeAttached();
  await page.getByRole("button", {name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("dispatch");
  await page.getByRole("searchbox").press("Enter");
}
const near = (count:number, place = wire(30,20)) => Array.from({length:count}, (_,i) => row(`Harbour ${letters(i)} dispatch`,place,i + 1));
const far = (count:number, place = wire(140,-35)) => Array.from({length:count}, (_,i) => row(`Synthetic dispatch ${letters(i)} arrives`,place,i + 100));

const list = (page:Page) => page.getByRole("region", {name:"Headlines from this area"});
const world = (page:Page) => list(page).getByRole("list", {name:"Worldwide headlines"});
const heading = (page:Page) => list(page).getByRole("heading", {name:"More headlines from the whole world", exact:true});
const broader = (page:Page) => list(page).getByText("Look in reports placed only in a country or region");
const ring = (page:Page) => list(page).getByRole("listitem").filter({hasText:"Harbour"});
/** Each different thing that the list's status line says, from the start of the page. */
async function heard(page:Page) {
  await page.addInitScript(() => {
    const said:string[] = [];
    Object.assign(window,{said});
    new MutationObserver(() => {
      for (const line of document.querySelectorAll("#reader-headlines section[data-language] [role=status]")) {
        if (line.textContent && said.at(-1) !== line.textContent) said.push(line.textContent);
      }
    }).observe(document,{subtree:true,childList:true,characterData:true});
  });
  return () => page.evaluate(() => (window as unknown as {said:string[]}).said);
}

test("one headline in the ring is followed by the newest of the whole world, then by the countries", async ({page}) => {
  // One of the world's is the ring's own report at a second place, with a newer copy from another outlet.
  const [own] = near(1) as [Row], copy = row(own[0],0,99);
  await day(page,[own],[[own[0],0,own[2],wire(140,-35),[...copy[4],...own[4]]],...far(20)]);
  const said = await heard(page), live:string[] = [];
  page.on("request", request => { if (/\/live\/.*titles/.test(request.url())) live.push(request.url()); });
  await page.goto(HOME);
  await expect(world(page).getByRole("listitem")).toHaveCount(12);
  await expect(ring(page)).toHaveCount(1);
  await expect(world(page).getByText("Harbour")).toHaveCount(0);
  await expect(list(page).getByText("The newest ones are shown.")).toBeAttached();
  await expect(broader(page)).toBeAttached();
  // From the top down: the ring's own, the heading, the world, the countries.
  const tops = await Promise.all([ring(page),heading(page),world(page),broader(page)].map(part => part.evaluate(el => el.getBoundingClientRect().top)));
  expect(tops).toEqual([...tops].sort((a,b) => a - b));
  // The map and its count are of the ring.
  await expect(list(page).getByText("The map shows only the headlines from this area.")).toBeAttached();
  await expect(page.getByText(/^1\s*headline with this topic/).first()).toBeAttached();
  expect((await said()).filter(text => /world/i.test(text))).toEqual([]);
  expect(live).toEqual([]);
  const {violations} = await new AxeBuilder({page}).analyze();
  expect(violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
});

test("a ring with several pages comes to its end first", async ({page}) => {
  await day(page,near(60),far(20));
  await page.goto(HOME);
  const more = list(page).getByRole("button", {name:"Show more headlines"});
  await expect(ring(page)).toHaveCount(50);
  await expect(more).toBeAttached();
  await page.waitForTimeout(500);
  await expect(heading(page)).toHaveCount(0);
  await expect(list(page).getByText("The map shows only the headlines listed here.")).toBeAttached();
  await more.press("Enter");
  await expect(world(page).getByRole("listitem")).toHaveCount(12);
  await expect(heading(page)).toBeAttached();
  await expect(ring(page)).toHaveCount(60);
  await expect(more).toHaveCount(0);
});

test("when the ring and the world list everything, no country is offered", async ({page}) => {
  await day(page,near(1),far(1),[country]);
  await search(page);
  await expect(world(page).getByRole("listitem")).toHaveCount(2);
  await expect(heading(page)).toBeAttached();
  await expect(list(page).getByText("The newest ones are shown.")).toHaveCount(0);
  await expect(broader(page)).toHaveCount(0);
});

test("when the world has nothing more, nothing is added", async ({page}) => {
  await day(page,near(1),[]);
  await search(page);
  await expect(ring(page)).toHaveCount(1);
  await expect(broader(page)).toHaveCount(0);
  await expect(world(page)).toHaveCount(0);
  await expect(heading(page)).toHaveCount(0);
  await expect(list(page).getByText("Searching worldwide…")).toHaveCount(0);
  await expect(list(page).getByText("The map shows only the headlines from this area.")).toBeAttached();
});

test("a chosen hour and language say what the world's headlines are", async ({page}) => {
  await page.goto("/?ll=20,30&q=dispatch&lang=en&at=2026-11-30T00&span=1");
  await expect(list(page).getByRole("heading", {name:"More headlines from the whole world and the whole day"})).toBeAttached();
  await expect(list(page).getByText("They are in all languages.")).toBeAttached();
  await expect(world(page).getByRole("link", {name:"Synthetic country dispatch"})).toBeAttached();
  await expect(world(page).getByRole("link", {name:"Synthetic city dispatch"})).toHaveCount(0);
});

test("Show on map on a headline of the world, then Back, returns to its row", async ({page,isMobile}) => {
  const files = await day(page,near(30,wire(140,-35)),[...far(5,wire(30.5,20.5)),city],[],[square(140,-35),square(30,20)]);
  await page.goto(SEA + (isMobile ? "&drawer=half" : ""));
  const item = world(page).getByRole("listitem").filter({hasText:"Synthetic city dispatch"});
  const show = item.getByRole("button", {name:/Show on map/});
  await show.scrollIntoViewIfNeeded();
  await show.click();
  await expect(page.getByRole("complementary", {name:"Placed using GDELT data"}).getByRole("link")).toBeVisible();
  await page.goBack();
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBe("-35,140");
  await expect(item.getByRole("link")).toBeFocused();
  await expect(item).toBeInViewport();
  await expect(ring(page)).toHaveCount(30);
  if (isMobile) await expect(page.locator("[data-detent]")).toHaveAttribute("data-detent","half");
  // After a reload on the pin the world has to be read again, and comes well after the ring's own list.
  await show.click();
  await expect(page.getByRole("complementary", {name:"Placed using GDELT data"}).getByRole("link")).toBeVisible();
  files.wait = 1_000;
  await page.reload();
  await expect(page.getByRole("complementary", {name:"Placed using GDELT data"}).getByRole("link")).toBeVisible();
  await page.goBack();
  await expect(item.getByRole("link")).toBeFocused();
  await expect(item).toBeInViewport();
});

test("a worldwide search that fails under the ring's list says so once and can be tried again", async ({page}) => {
  const files = await day(page,near(1),far(20));
  files.broken = true;
  await page.goto(HOME);
  await expect(ring(page)).toHaveCount(1);
  await expect(list(page).getByRole("status")).toHaveText("Worldwide search could not load.");
  // The sentence about the map is of the ring alone, so it does not change when the world arrives.
  await expect(list(page).getByText("The map shows only the headlines from this area.")).toBeAttached();
  await expect(broader(page)).toBeAttached();
  files.broken = false;
  await list(page).getByRole("button", {name:"Search worldwide"}).press("Enter");
  await expect(world(page).getByRole("link").first()).toBeFocused();
  await expect(list(page).getByRole("status")).toHaveCount(0);
});
