import {serveEmptyDetailTiles, withoutWebGL2, openList } from "./support";
import {readFileSync} from "node:fs";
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
  await expect(page.getByText("Reports per hour, whole world", {exact:false})).toBeVisible();
  await page.getByRole("combobox",{name:"How much time to show"}).selectOption("6");
  await expect(page).toHaveURL(/span=6/);
  await page.getByRole("dialog",{name:"Explore the day"}).getByRole("button",{name:"Latest",exact:true}).click();
  await expect.poll(() => new URL(page.url()).searchParams.has("span")).toBe(false);
});

test("Back restores the worldwide search and Forward reopens its collection hour and pin", async ({page}) => {
  // Put the real fixture hit last in a full, bounded page so Back must restore a scroll offset.
  await page.route("**/terms-*.json",route => route.fulfill({json:{dispatch:Array.from({length:12},(_,i) => i)}}));
  await page.route("**/rows-0.json",async route => {
    const rows = await (await route.fetch()).json();
    const hit = rows.find((row:unknown[]) => row[0] === "Synthetic city dispatch");
    const [, lang, hash, place, [[iv, key, t, outlet]]] = hit;
    const others = Array.from({length:11},(_,i) =>
      ["Synthetic comparison dispatch " + i,lang,hash + i,place,[[iv,key + i + 1,t,outlet,"https://comparison.example/" + i]]]);
    await route.fulfill({json:[...others,hit]});
  });
  await page.goto("/?ll=-35,140");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("dispatch");
  await page.getByRole("button",{name:"Search worldwide"}).click();
  const results = page.getByRole("region",{name:"Worldwide headlines"});
  await expect(results.getByRole("link",{name:"Synthetic city dispatch"})).toHaveAttribute("href",/^https:\/\/.*\.example\//);
  const selected = results.getByRole("listitem").filter({hasText:"Synthetic city dispatch"});
  const explore = selected.getByRole("button",{name:/Show on the map/});
  // On the reader's clock, day first, like every other moment on the page.
  await expect(explore.locator("time")).toContainText(/30 Nov \d\d:\d\d/);
  await expect(explore.locator("time")).toHaveAttribute("title",/UTC$/);
  // The outlet gave no time of its own, so the time is GDELT's.
  await expect(explore).toContainText("collected 30 Nov");
  await explore.scrollIntoViewIfNeeded();
  const scrollTop = await page.getByRole("dialog").evaluate(dialog => dialog.scrollTop);
  expect(scrollTop).toBeGreaterThan(0);
  await explore.click();
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("ll")?.split(",")[0])).toBeCloseTo(20,2);
  const pinned = page.getByRole("complementary",{name:"Placed using GDELT data"})
    .getByRole("link",{name:"Synthetic city dispatch"});
  await expect(pinned).toBeVisible();
  const destination = page.url();
  // The searched words are the subject there, and the time is the reader's own.
  expect(["q","at","span"].map(name => new URL(destination).searchParams.get(name))).toEqual(["dispatch",null,null]);
  // The prior immutable list is already in this tab.
  await page.route("**/reader-search/v3/*/terms-*.json",route => route.abort());
  await page.goBack();
  await expect.poll(() => new URL(page.url()).searchParams.get("ll")).toBe("-35,140");
  await expect(pinned).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveValue("dispatch");
  await expect(explore).toBeFocused();
  await expect.poll(() => page.getByRole("dialog").evaluate(dialog => dialog.scrollTop)).toBeCloseTo(scrollTop,0);
  await page.goForward();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(destination);
  await expect(pinned).toBeVisible();
  await page.goBack();
  await expect(explore).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button",{name:"Search",exact:true})).toBeFocused();
  await page.goForward();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("worldwide wire copies keep their sources and return focus to the exact replay", async ({page}) => {
  await page.route("**/terms-*.json",route => route.fulfill({json:{library:[0,1,2]}}));
  const core = "Synthetic council approves new winter library opening plan";
  const path = "/2026/11/30/synthetic-council-approves-new-winter-library-opening-plan/";
  await page.route("**/rows-0.json",async route => {
    const rows = await (await route.fetch()).json();
    const hit = rows.find((row:unknown[]) => row[0] === "Synthetic city dispatch");
    const [, lang, hash, place, [[iv, key, t, outlet, url]]] = hit;
    const london = [20398, -43, 25643];
    await route.fulfill({json:[
      [core + " – Harbor Daily",lang,hash + 1,london,[[iv + 4,key + 1,t,"harbordaily.example","https://harbordaily.example" + path]]],
      [core.replace("approves","rejects") + " – Harbor Daily",lang,hash + 2,place,[[iv,key + 2,t,outlet,url]]],
      [core + " – Valley Register",lang,hash + 3,place,[[iv,key,t,"valleyregister.example","https://valleyregister.example" + path]]],
    ]});
  });
  await page.goto("/?ll=-35,140");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("library");
  await page.getByRole("button",{name:"Search worldwide"}).click();
  const list = page.getByRole("region",{name:"Worldwide headlines"});
  await expect(list.getByRole("link")).toHaveCount(2);
  const disclosure = list.locator("details");
  await expect(disclosure).toHaveCount(1);
  await expect(list.getByRole("button",{name:/Show on the map.*near London/})).toBeVisible();
  await disclosure.getByText("1 other copy").click();
  await expect(list.getByRole("link")).toHaveCount(3);
  await expect(disclosure.getByRole("link",{name:/Valley Register/})).toHaveAttribute("href","https://valleyregister.example"+path);
  const replay = disclosure.getByRole("button",{name:/Show on the map/});
  const leadTime = list.getByRole("button",{name:/Show on the map.*near London/}).locator("time");
  const time = await replay.locator("time").getAttribute("datetime");
  await expect(leadTime).not.toHaveAttribute("datetime",time ?? "");
  await replay.click();
  await expect(page.getByRole("complementary",{name:"Placed using GDELT data"}).getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
  expect(new URL(page.url()).searchParams.get("q")).toBe("library");
  expect(new URL(page.url()).searchParams.has("at")).toBe(false);
  await page.goBack();
  await expect(disclosure).toHaveAttribute("open","");
  await expect(replay).toBeFocused();
});

test("shared links reopen the same edition and pinned story without consulting the live pointer", async ({page}) => {
  await page.goto("/?ll=20,30");
  await page.getByRole("button",{name:/Show on map/}).first().click();
  await expect(page.getByRole("complementary",{name:"Placed using GDELT data"})).toBeVisible();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const url = new URL(await page.getByRole("textbox",{name:"View link"}).inputValue());
  expect(url.searchParams.get("edition")).toMatch(/^[a-f0-9]{32}$/);
  expect(url.searchParams.get("story")).toMatch(/^\d+\.\d+$/);
  await page.route("**/data/now.json",route => route.abort());
  await page.goto(url.href);
  await expect(page.getByRole("complementary",{name:"Placed using GDELT data"}).getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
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

test("history switches immutable editions with the same sequence without retaining prior rows", async ({page}) => {
  await page.goto("/?ll=20,30");
  const english = page.getByRole("link",{name:"Synthetic city dispatch"});
  const arabic = page.locator("li a[lang=ar]");
  await expect(english).toBeVisible();
  const fixture = new URL("./fixtures/reader-scripts/now.json",import.meta.url);
  const manifest = JSON.parse(readFileSync(fixture,"utf8")).manifest as string;
  const key = manifest.split("/").at(-1)?.replace(".json","");
  await page.evaluate(key => {
    const url = new URL(location.href);
    url.searchParams.set("pass","2026-11-30."+key);
    history.pushState({}, "",url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  },key);
  await expect(arabic).toBeVisible();
  await expect(english).toHaveCount(0);
  await page.goBack();
  await expect(english).toBeVisible();
  await expect(arabic).toHaveCount(0);
});

test("the static reader names a city chosen in Search and restores it from a link", async ({page}) => {
  await withoutWebGL2(page);
  await page.goto("/?ll=20,30");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("Paris");
  await page.getByRole("button",{name:"Paris, France"}).first().click();
  const city = page.getByRole("heading",{name:"Paris, France",exact:true});
  await expect(city).toBeVisible();
  await expect(page.locator("#gl-first-paint")).toHaveAttribute("src",/e000\.svg$/);
  await page.goBack();
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toHaveCount(1);
  await page.goForward();
  await expect(city).toBeVisible();
  await page.reload();
  await expect(city).toBeVisible();
});

test("dismissing phone Timeline restores the previous drawer and reading position", async ({page}, info) => {
  test.skip(!info.project.name.endsWith("phone"), "uses the portrait newspaper drawer");
  await page.setViewportSize({width:320,height:568});
  const pointer = new URL("./fixtures/reader-scripts/now.json",import.meta.url);
  await page.route("**/data/now.json", route => route.fulfill({path:pointer.pathname}));
  const drawer = page.locator("[data-detent]");
  const paper = page.getByRole("complementary", {name:"News from this area"});
  const list = paper.getByRole("group", {name:"News from this area", exact:true});
  const offset = () => list.evaluate(el => el.scrollTop);
  const timeline = page.getByRole("button", {name:"Timeline", exact:true});
  const dialog = page.getByRole("dialog");

  for (const [detent, dismiss] of [["full","Close"],["half","Escape"],["full","Timeline"],["half","Share"]] as const) {
    await page.goto(`/?ll=20,30&drawer=${detent}`);
    await expect(drawer).toHaveAttribute("data-detent", detent);
    await expect(list.locator("li a[lang=th]")).toBeAttached();
    // Rows can paint before WebGL is ready. Their map control then wraps each one onto another
    // line, and scroll anchoring keeps the story in view. Scroll once the rows are complete.
    await expect(list.getByRole("button", {name:/Show on map/}).first()).toBeVisible();
    const position = await list.evaluate(el => {el.scrollTop = 180; return el.scrollTop;});
    expect(position).toBeGreaterThan(0);
    await timeline.click();
    await expect(drawer).toHaveAttribute("data-detent","peek");
    if (dismiss === "Escape") {
      await timeline.focus();
      await page.keyboard.press("Escape");
    } else if (dismiss === "Close") await dialog.getByRole("button",{name:"Close",exact:true}).click();
    else await page.getByRole("button",{name:dismiss,exact:true}).click();

    if (dismiss === "Share") {
      await expect(dialog).toHaveAccessibleName("Share this view");
      const link = new URL(await dialog.getByRole("textbox", {name:"View link"}).inputValue());
      expect(link.searchParams.get("drawer")).toBe(detent);
      await page.keyboard.press("Escape");
    }
    await expect(dialog).toHaveCount(0);
    await expect(drawer).toHaveAttribute("data-detent",detent);
    await expect.poll(offset).toBe(position);
    if (dismiss !== "Share") await expect(timeline).toBeFocused();
  }
});

test("Timeline never restores the old drawer over a new edition, drawer choice or history entry", async ({page}, info) => {
  test.skip(!info.project.name.endsWith("phone"), "uses the portrait newspaper drawer");
  const drawer = page.locator("[data-detent]");
  const timeline = page.getByRole("button", {name:"Timeline", exact:true});
  const dialog = page.getByRole("dialog");
  const finish = async () => {
    await dialog.getByRole("button",{name:"Close",exact:true}).click();
    await expect(dialog).toHaveCount(0);
  };

  await page.goto("/?ll=20,30&drawer=full");
  await expect(drawer).toHaveAttribute("data-detent","full");
  await timeline.click();
  await expect(drawer).toHaveAttribute("data-detent","peek");
  await dialog.getByRole("combobox", {name:"How much time to show"}).selectOption("6");
  await finish();
  await expect(drawer).toHaveAttribute("data-detent","peek");
  await expect(page).toHaveURL(/span=6/);

  await openList(page);
  await expect(drawer).toHaveAttribute("data-detent","full");
  await timeline.click();
  await expect(drawer).toHaveAttribute("data-detent","peek");
  await page.getByRole("button", {name:"More news",exact:true}).press("Enter");
  await finish();
  await expect(drawer).toHaveAttribute("data-detent","half");

  await timeline.click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    const next = new URL(location.href);
    next.searchParams.delete("drawer");
    history.pushState(history.state,"",next);
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(dialog).toHaveCount(0);
  await expect(drawer).toHaveAttribute("data-detent","peek");
});

test("phone playback advances after revealing the globe and pauses from the masthead",async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const root = new URL("./fixtures/lens-feed/",import.meta.url);
  const pointer = JSON.parse(readFileSync(new URL("now.json",root),"utf8"));
  const manifest = JSON.parse(readFileSync(new URL(pointer.manifest,root),"utf8"));
  await page.clock.setFixedTime(new Date("2026-12-03T16:30:00Z"));
  const stamps = ["00","01","06","07"].map(hour => "2026-11-30T"+hour+":00:00Z");
  manifest.open = stamps.map(stamp => ({...manifest.open[0],stamp}));
  pointer.streams.english = {stamp:stamps[3],listed_at:stamps[3]};
  manifest.written_at = pointer.written_at = stamps[3];
  const body = JSON.stringify(manifest);
  const {createHash} = await import("node:crypto");
  pointer.manifest = "live/dt=2026-11-30/manifest/"+createHash("sha256").update(body).digest("hex").slice(0,32)+".json";
  await page.route("**/data/"+pointer.manifest,route => route.fulfill({contentType:"application/json",body}));
  await page.route("**/data/now.json",route => route.fulfill({json:pointer}));
  await page.goto("/?ll=20,30");
  await page.getByRole("button",{name:"Timeline",exact:true}).click();
  const duration = page.getByRole("combobox",{name:"How much time to show"});
  await expect(duration).toHaveValue("24");
  await page.getByRole("button",{name:"Previous hour",exact:true}).click();
  await expect(duration).toHaveValue("24");
  await expect(page).toHaveURL(/at=2026-11-30T06/);
  const selectedRange = await page.getByRole("slider").getAttribute("aria-valuetext");
  if (!selectedRange) throw new Error("Missing replay time range");
  const replayTag = page.getByRole("button",{name:/Go back to the latest news/});
  await expect(replayTag).toContainText(selectedRange);
  await duration.selectOption("6");
  await expect(page.getByRole("dialog").locator("[data-in-window]")).toHaveCount(2);
  await page.getByRole("button",{name:"Latest",exact:true}).click();
  const drawer = page.locator("[data-detent]");
  await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click();
  await openList(page);
  await expect(drawer).toHaveAttribute("data-detent","full");
  await page.getByRole("button",{name:"Timeline",exact:true}).click();
  await page.getByRole("button",{name:"Play the day",exact:true}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(drawer).toHaveAttribute("data-detent","peek");
  await expect(page).toHaveURL(/at=2026-11-30T01/, {timeout:12_000});
  await expect(page.locator("#data-clock-summary").getByText(/^Paused/)).toBeVisible();
  const pause = page.getByRole("button",{name:"Pause replay",exact:true});
  await expect(pause).toHaveText("Pause",{useInnerText:true});
  await expect(pause).toBeInViewport({ratio:1});
  await pause.click();
  await expect(page.getByRole("button",{name:"Timeline",exact:true})).toBeVisible();
  const paused = page.url();
  await page.waitForTimeout(2600);
  expect(page.url()).toBe(paused);
});

test("the open timeline leaves the Lens visible while scrubbing on a phone",async ({page}) => {
  for (const size of [{width:390,height:844},{width:320,height:568},{width:640,height:320}]) {
    await page.setViewportSize(size);
    await page.goto("/?ll=20,30");
    await expect(page.getByRole("button",{name:"Zoom in"})).toBeVisible();
    await page.getByRole("button",{name:"Timeline",exact:true}).click();
    const controls = await page.getByRole("dialog",{name:"Explore the day"}).boundingBox();
    const ring = await page.locator("[data-lens-ring]").boundingBox();
    if (!controls || !ring) throw new Error("Missing timeline or Lens");
    expect(controls.y >= ring.y+ring.height || controls.x >= ring.x+ring.width).toBe(true);
    await expect(page.getByRole("slider")).toBeInViewport();
    if (size.height > size.width) {
      const paper = await page.getByRole("complementary",{name:"News from this area"}).boundingBox();
      expect(paper && controls.y + controls.height <= paper.y + 1).toBe(true);
      const help = page.getByRole("dialog").locator("section > p").last();
      await expect(help).toBeInViewport({ratio:1});
      await expect(page.getByRole("combobox",{name:"How much time to show"})).toBeInViewport({ratio:1});
    }
  }
});

test("opening the phone timeline paints the map in the resized frame", async ({page}, info) => {
  test.skip(!info.project.name.endsWith("phone"), "the phone timeline docks below the globe");
  await page.goto("/?ll=20,30");
  await expect(page.getByRole("region",{name:"Interactive globe"})).toBeVisible();
  const map = page.locator("canvas.maplibregl-canvas");
  await map.evaluate(canvas => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("The globe canvas is missing");
    const height = canvas.height;
    const probe = document.createElement("canvas");
    probe.width = probe.height = 16;
    const pixels = probe.getContext("2d");
    if (!pixels) throw new Error("The map paint probe needs a 2D canvas");
    const resize = new ResizeObserver(() => {
      if (canvas.height === height) return;
      // Observe after MapLibre resizes its backing canvas, before another frame can paint.
      pixels.drawImage(canvas,0,0,16,16);
      canvas.dataset.paintedOnResize = String(pixels.getImageData(0,0,16,16).data
        .some((value,index) => index % 4 !== 3 && value > 10));
      resize.disconnect();
    });
    resize.observe(canvas);
  });
  await page.getByRole("button",{name:"Timeline",exact:true}).tap();
  await expect(page.getByRole("dialog",{name:"Explore the day"})).toBeVisible();
  await expect(map).toHaveAttribute("data-painted-on-resize","true");
});

test("a place search leaves the opening newspaper behind it and Forward restores the destination", async ({page}) => {
  await page.goto("/");
  const original = page.getByRole("link",{name:"Synthetic city dispatch"});
  await expect(original).toHaveCount(1);
  const openingLength = await page.evaluate(() => history.length);
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("Tokyo");
  await page.getByRole("button",{name:"Tokyo, Japan"}).click();
  await expect(page.getByRole("heading",{name:"Tokyo, Japan"})).toBeVisible();
  await expect(original).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(openingLength + 1);
  const destination = page.url();
  await page.goBack();
  await expect(original).toHaveCount(1);
  await page.goForward();
  await expect(page).toHaveURL(destination);
  await expect(page.getByRole("heading",{name:"Tokyo, Japan"})).toBeVisible();
  await expect(original).toHaveCount(0);
  // Reselecting a place leaves history alone and respects focus moved before the queued close event.
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("Tokyo");
  const globe = page.getByRole("region",{name:"Interactive globe"});
  const closed = page.getByRole("dialog").evaluate(dialog =>
    new Promise<void>(resolve => dialog.addEventListener("close",() => resolve(),{once:true})));
  await globe.evaluate(element => document.addEventListener("click", () => (element as HTMLElement).focus(), {once:true}));
  await page.getByRole("button",{name:"Tokyo, Japan"}).click();
  await closed;
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(globe).toBeFocused();
  expect(await page.evaluate(() => history.length)).toBe(openingLength + 1);
  await page.keyboard.press("ArrowLeft");
  await expect(page).not.toHaveURL(destination);
  expect(await page.evaluate(() => history.length)).toBe(openingLength + 1);
});

test("place history keeps the preceding language, topic, drawer and shared aperture", async ({page}) => {
  await serveEmptyDetailTiles(page);
  await page.goto("/?ll=20,30&r=35&lang=es&q=dispatch&drawer=half#reader");
  const region = page.getByRole("region",{name:"Headlines from this area"});
  await expect(region).toHaveAttribute("data-language","es");
  const before = page.url();
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("Tokyo");
  await page.getByRole("button",{name:"Tokyo, Japan"}).click();
  await expect(page.getByRole("heading",{name:"Tokyo, Japan"})).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.has("q")).toBe(false);
  await page.keyboard.press("1");
  await expect(region).toHaveAttribute("data-language","en");
  await page.goBack();
  await expect(page).toHaveURL(before);
  await expect(region).toHaveAttribute("data-language","es");
  await expect(page.getByRole("button",{name:"Clear topic"})).toBeVisible();
  await expect(page.locator("[data-detent=half]")).toHaveCount(1);
  await page.goForward();
  await expect(page.getByRole("heading",{name:"Tokyo, Japan"})).toBeVisible();
  await expect(region).toHaveAttribute("data-language","en");
  await expect(page.getByRole("button",{name:"Clear topic"})).toHaveCount(0);
});

test("timeline and newspaper controls preserve the searched ring and leave zoom usable", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto("/");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("searchbox").fill("Tokyo");
  await page.getByRole("button",{name:"Tokyo, Japan",exact:true}).first().click();
  await expect(page.getByRole("heading",{name:"Tokyo, Japan",exact:true})).toBeVisible();
  const radius = page.getByLabel("Reach of the ring");
  const original = await radius.textContent() ?? "";
  expect(original).toBe("within 150 km");
  const recorded = Number(new URL(page.url()).searchParams.get("r"));
  expect(recorded).toBe(150);
  await page.getByRole("button",{name:"Timeline",exact:true}).click();
  await expect(page.getByRole("slider")).toBeVisible();
  await expect(radius).toHaveText(original);
  await page.getByRole("button",{name:"Zoom in",exact:true}).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button",{name: "More news", exact: true}).click();
  await expect(page.locator('[data-detent="half"]')).toBeVisible();
  await page.getByRole("button",{name:"Share",exact:true}).click();
  const shared = new URL(await page.getByRole("textbox",{name:"View link"}).inputValue());
  expect(Math.abs(Number(shared.searchParams.get("r")) - recorded)).toBeLessThan(0.05);
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole("button",{name:"Timeline",exact:true}).click();
  for (const name of ["Zoom in","Zoom out"]) {
    const button = page.getByRole("button",{name,exact:true});
    await expect.poll(() => button.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })).toBe(true);
  }
});

test("phone map pins keep their location note visible when the newspaper expands", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto("/?ll=20,30&z=5");
  await page.getByRole("button",{name:/Show on map/}).first().click();
  const card = page.getByRole("complementary",{name:"Placed using GDELT data"});
  await expect(card.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
  await page.getByRole("button",{name: "More news", exact: true}).click();
  await expect(page.locator('[data-detent="half"]')).toBeVisible();
  await expect(card.getByText("The report may only mention this place.")).toBeInViewport({ratio:1});
});
