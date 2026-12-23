// "Show more headlines" adds rows below, older ones among them. What is on the page stays there, also after Back and Forward.
import {expect,test,type Page} from "@playwright/test";
import {openList} from "./support";

const list = (page:Page) => page.getByRole("region",{name:"Headlines from this area"});
const rows = (page:Page) => list(page).locator("li:has(> a)");
const older = (page:Page) => list(page).getByRole("button",{name:"Show more headlines"});
const titles = (page:Page) => list(page).locator("li > a").allInnerTexts();
const top = (page:Page, name:string) => list(page).getByRole("link",{name,exact:true}).first().evaluate(el => el.getBoundingClientRect().top);

/** The list opens with fifty of this hour's sixty headlines. The hour before has eighty more stories
 * and three copies. Twenty of the stories are in two outlets, so a new list would start with them. */
async function open(page:Page, isMobile:boolean, address = "/?ll=20,30") {
  await page.route("**/data/now.json",route =>
    route.continue({url:new URL("moving-list/older.json",route.request().url()).href}));
  await page.goto(address);
  if (address !== "/?ll=20,30") return;
  await expect(rows(page)).toHaveCount(50);
  if (isMobile) await openList(page);
}

test("older headlines go below the shown ones, and older copies join their rows", async ({page,isMobile}) => {
  await open(page,isMobile);
  const first = await titles(page), last = first.at(-1) ?? "";
  await expect(rows(page).first().getByText("2 outlets")).toHaveCount(0);
  await older(page).scrollIntoViewIfNeeded();
  const before = await top(page,last);
  await older(page).click();
  await expect(rows(page)).toHaveCount(100);
  const second = await titles(page);
  expect(second.slice(0,50)).toEqual(first);
  await expect.poll(async () => Math.abs(await top(page,last) - before)).toBeLessThan(2);
  await expect(rows(page).first().getByRole("button",{name:"2 outlets"})).toBeAttached();

  await older(page).click();
  await expect(rows(page)).toHaveCount(140);
  const all = await titles(page);
  expect(all.slice(0,100)).toEqual(second);
  expect(new Set(all).size).toBe(140);
  await expect(older(page)).toHaveCount(0);
});

test("the keyboard stays on the button, and goes to the new headlines when the button is gone", async ({page,isMobile}) => {
  await open(page,isMobile);
  const last = (await titles(page)).at(-1) ?? "";
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/live/**",async route => { await hold; await route.continue(); });
  await older(page).focus();
  const before = await top(page,last);
  try {
    await page.keyboard.press("Enter");
    await expect(list(page).getByRole("status")).toHaveText("Updating headlines…");
    await expect(older(page)).toBeFocused();
    // Another press while the page loads asks for nothing more.
    await page.keyboard.press("Enter");
  } finally { release(); }
  await expect(rows(page)).toHaveCount(100);
  await expect(older(page)).toBeFocused();
  await expect.poll(async () => Math.abs(await top(page,last) - before)).toBeLessThan(2);

  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(140);
  await expect(rows(page).nth(100).getByRole("link").first()).toBeFocused();
  await expect.poll(async () => Math.abs(await top(page,last) - before)).toBeLessThan(2);
});

for (const way of ["Back from another page","Back from another place","Forward"] as const) {
  for (const where of ["partway down","at the top"] as const) {
    test(`${way} returns to the same longer list, ${where}`, async ({page,isMobile}) => {
      await open(page,isMobile,way === "Forward" ? "/?ll=35,139" : undefined);
      const search = async (place:string) => {
        await page.getByRole("button",{name:"Search",exact:true}).click();
        await page.getByRole("searchbox").fill(place);
        await page.getByRole("searchbox").press("Enter");
      };
      if (way === "Forward") {
        await expect(rows(page)).toHaveCount(0);
        await search("Kerma");
        await expect(rows(page)).toHaveCount(50);
        if (isMobile) await openList(page);
      }
      await older(page).click();
      await expect(rows(page)).toHaveCount(100);
      const shown = await titles(page);
      const row = rows(page).nth(where === "at the top" ? 0 : 60), title = await row.getByRole("link").first().innerText();
      await expect(async () => {
        await row.evaluate((el, start) => {
          if (!start) return el.scrollIntoView({block:"center"});
          for (let box = el.parentElement; box; box = box.parentElement) if (box.scrollTop) box.scrollTop = 0;
        }, where === "at the top");
        await expect(row).toBeInViewport({timeout:500});
      }).toPass();
      const before = await top(page,title);
      // The place is in the history entry a moment after the last scroll.
      await page.waitForTimeout(400);

      if (way === "Back from another page") {
        // Without scrolling to it: the link stands below the last headline.
        await page.getByRole("link",{name:"Sources",exact:true}).evaluate(el => (el as HTMLElement).click());
        await expect(page.getByRole("heading",{level:1,name:"Sources and attributions"})).toBeVisible();
        await page.goBack();
      } else if (way === "Back from another place") {
        await search("Tokyo");
        await expect(rows(page)).toHaveCount(0);
        await page.goBack();
      } else {
        await page.goBack();
        await expect(rows(page)).toHaveCount(0);
        await page.goForward();
      }
      await expect(rows(page)).toHaveCount(100);
      expect(await titles(page)).toEqual(shown);
      await expect.poll(async () => Math.abs(await top(page,title) - before)).toBeLessThan(2);
      if (way !== "Back from another page") return;

      // The list goes on from here, also when a screen reader presses the button with a click alone.
      await older(page).evaluate(el => (el as HTMLElement).click());
      await expect(rows(page)).toHaveCount(140);
      const all = await titles(page);
      expect(all.slice(0,100)).toEqual(shown);
      await page.waitForTimeout(400);
      await page.getByRole("link",{name:"Sources",exact:true}).evaluate(el => (el as HTMLElement).click());
      await expect(page.getByRole("heading",{level:1,name:"Sources and attributions"})).toBeVisible();
      await page.goBack();
      await expect(rows(page)).toHaveCount(140);
      expect(await titles(page)).toEqual(all);
    });
  }
}

test("another language or another place starts a new list", async ({page,isMobile}) => {
  await open(page,isMobile);
  await older(page).click();
  await expect(rows(page)).toHaveCount(100);
  await page.getByRole("combobox",{name:"Source language"}).selectOption("en");
  await expect(rows(page)).toHaveCount(50);
  if (isMobile) return; // A full drawer covers the globe.
  await older(page).click();
  await expect(rows(page)).toHaveCount(100);
  const globe = page.getByRole("region",{name:"Interactive globe"});
  await globe.focus();
  await globe.press("ArrowRight");
  await expect(rows(page)).toHaveCount(50);
});

test.describe("with motion", () => {
  test.use({contextOptions:{reducedMotion:"no-preference"}});

  test("a longer list is not a new arrival, so its first row does not light up again", async ({page,isMobile}) => {
    await page.addInitScript(() => {
      let answers = 0;
      Object.defineProperty(window,"__answers",{get:() => answers});
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames,options) {
        if (typeof options === "object" && options.id === "settle-moment") answers++;
        return animate.call(this,frames,options);
      };
    });
    const answers = () => page.evaluate(() => (window as unknown as {__answers:number}).__answers);
    await open(page,false);
    await expect.poll(answers).toBeGreaterThan(0);
    if (isMobile) await openList(page);
    // On a slow machine something late can still light the row. Only what the button causes is
    // counted: from when the number has stood still for two seconds.
    let before = 0;
    await expect(async () => {
      before = await answers();
      await page.waitForTimeout(2000);
      expect(await answers()).toBe(before);
    }).toPass();
    await older(page).click();
    await expect(rows(page)).toHaveCount(100);
    await page.waitForTimeout(1800);
    expect(await answers()).toBe(before);
  });
});
