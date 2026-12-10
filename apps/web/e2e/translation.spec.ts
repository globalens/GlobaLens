import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function arabicIssue(page: Page) {
  const pointer = new URL("./fixtures/reader-scripts/now.json", import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({ path: pointer.pathname }));
  await page.goto("/?ll=20,30&lang=ar");
  const list = page.getByRole("region", { name: "Headlines in the Lens" });
  const source = list.locator("li").filter({ has: page.locator("a[lang=ar]") }).first();
  return { source, button: source.getByRole("button", { name: "Translate", exact: true }) };
}

test("a browser pack is requested only after consent and the translation is displayed as English text", async ({page, context}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "Translator", { configurable: true, value: {
      availability: async () => "downloadable",
      create: async (options: {sourceLanguage: string; targetLanguage:string}) => {
        const counts = document.documentElement.dataset;
        counts["languagePair"] = options.sourceLanguage + "/" + options.targetLanguage;
        return { translate: async () => "<em>Example reading garden</em>", destroy() { counts["finished"] = "yes"; } };
      },
    }});
  });
  const {button} = await arabicIssue(page);
  await button.click();
  const dialog = page.getByRole("dialog", {name:"Translate headline"});
  await expect(dialog.getByText(/may download a language pack/)).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-language-pair");
  await context.setOffline(true);
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url() + (request.postData() ?? "")));
  await dialog.getByRole("button", {name:"Translate to English"}).click();
  const line = dialog.getByText("<em>Example reading garden</em>", {exact:true});
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("lang", "en");
  await expect(line).toHaveAttribute("dir", "ltr");
  await expect(dialog.locator("em")).toHaveCount(0);
  await expect(dialog.getByText("Translated on this device")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-language-pair", "ar/en");
  await expect(page.locator("html")).toHaveAttribute("data-finished", "yes");
  expect(requests.filter(url => url.includes("headline=") || /[\u0600-\u06ff]/u.test(decodeURI(url)))).toEqual([]);
  await dialog.getByRole("button", {name:"Close"}).click();
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("a browser without a translator can select the original from the reader and pinned card", async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window, "Translator", {configurable:true, value:undefined}));
  const {source, button} = await arabicIssue(page);
  const title = await source.locator("a[lang=ar]").innerText();
  await button.click();
  const dialog = page.getByRole("dialog", {name:"Translate headline"});
  await expect(dialog.getByText(/device’s text menu/)).toBeVisible();
  await dialog.getByRole("button", {name:"Select headline"}).click();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(title);
  const result = await new AxeBuilder({page}).analyze();
  expect(result.violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await source.getByRole("button", {name:/Show on map/}).click();
  const pin = page.getByRole("complementary", {name:"Place tagged by GDELT"});
  await pin.getByRole("button", {name:"Translate", exact:true}).click();
  await expect(dialog.getByText(title, {exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pin.getByRole("button", {name:"Translate", exact:true})).toBeFocused();
});

test("a worldwide headline without a publisher URL still opens translation inside search", async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window, "Translator", {configurable:true, value:{
    availability: async () => "unavailable",
  }}));
  await page.route("**/terms-*.json", route => route.fulfill({ json:{ dispatch:[0] } }));
  await page.route("**/rows-0.json", async route => {
    const [original] = await (await route.fetch()).json();
    await route.fulfill({ json:[{ ...original, title:"地元の図書館で新しい展示", language:255, url:null }] });
  });
  await page.goto("/?ll=20,30");
  await page.getByRole("button", {name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("dispatch");
  await page.getByRole("button", {name:"Search worldwide"}).click();
  const button = page.getByRole("region", {name:"Worldwide headlines"}).getByRole("button", {name:"Translate",exact:true});
  await button.click();
  const dialog = page.getByRole("dialog", {name:"Translate headline"});
  await expect(dialog.getByText("地元の図書館で新しい展示", {exact:true})).toBeVisible();
  await expect(dialog.getByRole("button", {name:"Select headline"})).toBeVisible();
  await dialog.getByRole("button", {name:"Close"}).click();
  await expect(button).toBeFocused();
  await expect(page.getByRole("dialog", {name:"Find a place or topic"})).toBeVisible();
});
