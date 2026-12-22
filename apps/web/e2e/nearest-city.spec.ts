import { expect, test, type Page } from "@playwright/test";

const device = {latitude:37.773413,longitude:-122.425621};
const city = "37.769,-122.417";
const action = "Find my nearest city";

async function mockLocation(page: Page) {
  await page.addInitScript(() => {
    let calls = 0;
    Object.defineProperty(window,"testLocationCalls",{get:() => calls});
    Object.defineProperty(navigator,"geolocation",{value:{
      getCurrentPosition(success: PositionCallback, fail: PositionErrorCallback) {
        calls++;
        window.addEventListener("test-location",event => {
          const answer = (event as CustomEvent).detail;
          if (typeof answer === "number") fail({code:answer,message:"Fixture browser failure"} as GeolocationPositionError);
          else success({coords:answer,timestamp:Date.now()} as GeolocationPosition);
        },{once:true});
      },
    }});
  });
}

async function reply(page: Page, answer: typeof device | number = device) {
  await page.evaluate(detail => window.dispatchEvent(new CustomEvent("test-location",{detail})),answer);
}

function requestCount(page: Page) {
  return page.evaluate(() => (window as Window & {testLocationCalls?:number}).testLocationCalls);
}

test.beforeEach(async ({page}) => {
  await mockLocation(page);
  await page.goto("/?ll=20,30");
});

test("the opt-in location match opens and shares only the indexed city", async ({page}) => {
  const requests: string[] = [];
  page.on("request",request => requests.push(request.url() + (request.postData() ?? "")));
  const search = page.getByRole("button",{name:"Search",exact:true});
  await search.click();
  expect(await requestCount(page)).toBe(0);
  await expect(page.getByRole("searchbox")).toBeFocused();
  const button = page.getByRole("button",{name:action});
  await expect(button).toHaveAccessibleDescription(/Your position stays on this device/);
  await button.click();
  expect(await requestCount(page)).toBe(1);
  await reply(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"San Francisco, United States"})).toBeVisible();
  const current = page.url();
  expect(new URL(current).searchParams.get("ll")).toBe(city);
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const share = await page.getByRole("textbox",{name:"View link"}).inputValue();
  expect(new URL(share).searchParams.get("ll")).toBe(city);
  await page.keyboard.press("Escape");
  await page.goBack();
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBe("20,30");
  await page.goForward();
  await expect(page).toHaveURL(current);
  const sent = [current,share,...requests].join("\n");
  for (const value of Object.values(device)) expect(sent).not.toContain(String(value));
});

test("location failures leave typed place search available", async ({page}) => {
  await page.getByRole("button",{name:"Search",exact:true}).click();
  const dialog = page.getByRole("dialog");
  const button = dialog.getByRole("button",{name:action});
  for (const code of [1,2,3]) {
    await button.click();
    await expect(dialog.getByRole("status")).toHaveText("Finding a nearby city…");
    await reply(page,code);
    await expect(dialog.getByRole("status")).toHaveText("Location unavailable. Type a city to search.");
  }
  await button.click();
  await reply(page,{latitude:0,longitude:0});
  await expect(dialog.getByRole("status")).toHaveText("No city we know is near you. Type a city to search.");
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBe("20,30");
  await dialog.getByRole("searchbox").fill("Tokyo");
  await dialog.getByRole("button",{name:"Tokyo, Japan"}).click();
  await expect(page.getByRole("heading",{name:"Tokyo, Japan"})).toBeVisible();
});

test("typing or dismissing Search invalidates a pending location result", async ({page}) => {
  const search = page.getByRole("button",{name:"Search",exact:true});
  await search.click();
  const button = page.getByRole("button",{name:action});
  const field = page.getByRole("searchbox");
  await button.click();
  await field.fill("Tokyo");
  await reply(page);
  await expect(field).toHaveValue("Tokyo");
  await expect(page.getByRole("button",{name:"Tokyo, Japan"})).toBeVisible();
  await field.clear();
  await button.click();
  await page.keyboard.press("Escape");
  await search.click();
  await reply(page);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(field).toBeFocused();
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBe("20,30");
});
