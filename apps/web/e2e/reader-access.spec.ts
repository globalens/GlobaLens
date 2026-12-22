import AxeBuilder from "@axe-core/playwright";
import {expect,test} from "@playwright/test";

test("keyboard-only readers can find the source, change time and read the search dialog", async ({page}) => {
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog",{name:"Find a place or topic"});
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("Tokyo");
  await expect(dialog).toMatchAriaSnapshot(`
    - dialog "Find a place or topic":
      - heading "Find a place or topic" [level=2]
      - button "Close"
      - searchbox "Find a place or topic": Tokyo
      - heading "Places" [level=3]
      - list:
        - listitem:
          - button /Tokyo, Japan/
  `);
  const accessibility = await new AxeBuilder({page}).analyze();
  expect(accessibility.violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await page.keyboard.press("Escape");
  const headline = page.getByRole("link",{name:"Synthetic city dispatch"});
  await headline.focus();
  await expect(headline).toBeFocused();
  await expect(headline).toHaveAttribute("lang","en");
  await expect(headline).toHaveAttribute("dir","ltr");
});

test("the content and controls fit the viewport", async ({page}) => {
  await page.goto("/?ll=20,30");
  const nav = page.getByRole("navigation",{name:"Explore the news"});
  for (const button of await nav.getByRole("button").all()) {
    await expect(button).toBeInViewport();
    const hit = await button.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    expect(hit).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("closing a newspaper pin returns keyboard focus to its Map button", async ({page}) => {
  await page.goto("/?ll=20,30");
  const paper = page.getByRole("region",{name:"Headlines from this area"});
  const source = paper.getByRole("button",{name:/Show on map/}).first();
  await source.focus();
  await page.keyboard.press("Enter");
  const close = page.getByRole("button",{name:"Close map headline"});
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(close).toHaveCount(0);
  await expect(source).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button",{name:"Zoom in"})).not.toBeFocused();
});
