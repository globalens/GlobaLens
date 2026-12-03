import {expect, test} from "@playwright/test";
import {warmPixelsAt} from "./support";

test("only a listed city headline can be hovered and pinned during a topic search", async ({page}) => {
  await page.goto("/?ll=20,30&z=4&q=dispatch");
  const globe = page.getByRole("region", {name:"Interactive globe"});
  const headline = page.getByRole("link", {name:"Synthetic city dispatch"});
  await expect(headline).toBeAttached();
  const centre = async () => {
    const box = await globe.boundingBox();
    if (!box) throw new Error("Missing globe bounds");
    return {x:box.x + box.width / 2, y:box.y + box.height / 2};
  };
  let {x,y} = await centre();
  const card = page.getByRole("complementary", {name:"Headline at this point"});
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeGreaterThan(60);
  await page.mouse.move(x,y);
  await expect(card).toContainText("Synthetic city dispatch");
  await page.mouse.click(x,y);
  await expect(card.getByRole("link")).toHaveAttribute("href", await headline.first().getAttribute("href") ?? "");
  await expect(page.getByRole("button", {name:"Close map headline"})).toBeAttached();

  await page.getByRole("button",{name:"Search",exact:true}).click();
  const field = page.getByRole("searchbox");
  await field.fill("absent keyword");
  await field.press("Enter");
  await expect(page.getByText("No matching headlines in this area.")).toBeAttached();
  await expect(card).toHaveCount(0);
  ({x,y} = await centre()); // The search sheet can change the phone drawer detent.
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeLessThan(20);
  await page.mouse.move(x,y);
  await page.mouse.click(x,y);
  await expect(card).toHaveCount(0);

  await page.getByRole("button",{name:"Clear topic"}).click();
  await expect(headline).toBeAttached();
  ({x,y} = await centre());
  await page.mouse.click(x,y);
  await expect(card.getByRole("link")).toBeAttached();
});

test("failed title loads have no topic marks, and retry and language changes update the visible point", async ({page}) => {
  await page.route("**/titles/*.arrow",route => route.abort());
  await page.goto("/?ll=20,30&z=4&q=dispatch");
  const section = page.getByRole("region", {name:"Headlines in the Lens"});
  const globe = page.getByRole("region", {name:"Interactive globe"});
  await expect(globe).toBeVisible({timeout:15_000});
  const box = await globe.boundingBox();
  if (!box) throw new Error("Missing globe bounds");
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await expect(section.getByRole("button", {name:"Retry"})).toBeAttached();
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeLessThan(20);
  await page.unroute("**/titles/*.arrow");
  await section.getByRole("button", {name:"Retry"}).click();
  await expect(section.getByRole("link", {name:"Synthetic city dispatch"})).toBeAttached();
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeGreaterThan(60);
  await globe.focus();
  await page.keyboard.press("2");
  await expect(section.getByRole("link")).toHaveCount(0);
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeLessThan(20);
  await page.keyboard.press("1");
  await expect.poll(() => warmPixelsAt(page,x,y)).toBeGreaterThan(60);
});

test("a restored location and historical hour clear the preceding topic pin", async ({page}) => {
  await page.goto("/?ll=20,30&z=4&q=dispatch");
  const section = page.getByRole("region", {name:"Headlines in the Lens"});
  const card = page.getByRole("complementary", {name:"Headline at this point"});
  const pin = section.getByRole("button", {name:/Show on map/}).first();
  await expect(pin).toBeAttached();
  await pin.click();
  await expect(card.getByRole("link")).toBeAttached();
  // Exercise the same popstate restore used by Back and Forward across shared views.
  for (const params of ["ll=-35,140", "ll=20,30", "at=2026-11-28T00&span=1"]) {
    await page.evaluate(query => {
      const url = new URL(location.href);
      for (const [key,value] of new URLSearchParams(query)) url.searchParams.set(key,value);
      history.pushState(history.state,"",url);
      dispatchEvent(new PopStateEvent("popstate"));
    },params);
    if (params === "ll=20,30") {
      await expect(pin).toBeAttached();
      await pin.click();
      await expect(card.getByRole("link")).toBeAttached();
    } else {
      await expect(card).toHaveCount(0);
      await expect(section.getByText("No matching headlines in this area.")).toBeAttached();
      await expect(pin).toHaveCount(0);
    }
  }
});
