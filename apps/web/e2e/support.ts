// Shared helpers for the browser checks.
import { expect, type Page, type Route } from "@playwright/test";

export const ORIGIN = `http://127.0.0.1:${process.env["GLOBALENS_E2E_PORT"] ?? 4321}`;
export const STRINGS = {
  failed: "Couldn’t load the latest data.",
  retry: "Retry",
  noWebgl: "This browser can show the globe as a still image.",
  paused: "Updates are paused. You can still read what is here.",
};

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** A version 1 now.json (pull request 16's shape), with stamps the given minutes before `now`. */
export function nowJson(now: number, { stampAgo = 10, writtenAgo = 2, seq = 412 }: { stampAgo?: number; writtenAgo?: number; seq?: number } = {}) {
  const stamp = now - stampAgo * 60_000;
  return {
    manifest: `live/dt=2026-11-14/manifest/${seq.toString(16).padStart(32, "0")}.json`,
    seq,
    streams: {
      english: { listed_at: iso(stamp + 4 * 60_000), stamp: iso(stamp) },
      translated: { listed_at: iso(stamp + 6 * 60_000), stamp: iso(stamp) },
    },
    v: 1,
    written_at: iso(now - writtenAgo * 60_000),
  };
}

/** Answer the local data plane's now.json with a body or an HTTP error. */
export async function serveNow(page: Page, answer: { body?: unknown; status?: number }) {
  await page.route("**/data/now.json", async (route: Route) => {
    if (answer.status && answer.status >= 400) return route.fulfill({ status: answer.status, body: "" });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer.body) });
  });
}

/** Serve an empty detail basemap without reaching the public tile provider. */
export async function serveEmptyDetailTiles(page: Page) {
  const host = "https://tiles.openfreemap.org";
  await page.route(host + "/**", route => new URL(route.request().url()).pathname === "/planet"
    ? route.fulfill({json: {tilejson: "3.0.0", tiles: [host + "/{z}/{x}/{y}.pbf"]}})
    : route.fulfill({contentType: "application/vnd.mapbox-vector-tile", body: Buffer.alloc(0)}));
}

/** Make WebGL2 unavailable before any script of the page runs. */
export async function withoutWebGL2(page: Page) {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error -- narrowing the overloads is not the point of a test stub
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      return type === "webgl2" ? null : original.call(this, type as "2d", ...(rest as []));
    };
  });
}

/** Collect every CSP violation the page reports, enforced or report-only. */
export async function recordViolations(page: Page) {
  await page.addInitScript(() => {
    const seen: { directive: string; blocked: string; disposition: string; sample: string }[] = [];
    (window as unknown as { __violations: typeof seen }).__violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        disposition: event.disposition,
        sample: event.sample,
      });
    });
  });
}

export async function violations(page: Page) {
  return page.evaluate(() => (window as unknown as { __violations: { directive: string; blocked: string; disposition: string; sample: string }[] }).__violations ?? []);
}

/** Inspect an actual rendered disc in CSS pixels. Use only with synthetic news fixtures. */
export async function warmPixelsAt(page: Page, x: number, y: number): Promise<number> {
  const png = await page.screenshot({clip:{x:x-9,y:y-9,width:18,height:18},scale:"css"});
  return page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D context missing");
    ctx.drawImage(bitmap,0,0);
    const pixels = ctx.getImageData(0,0,bitmap.width,bitmap.height).data;
    let warm = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] as number, g = pixels[i+1] as number, b = pixels[i+2] as number;
      // Match the amber point layer, including antialiased edges but excluding map text.
      if (r > 110 && r - g > 16 && g - b > 18) warm++;
    }
    return warm;
  }, Array.from(png));
}

/** The reading sheet and masthead may grow with text size. Their edges frame the visible globe. */
export async function visibleMap(page: Page) {
  const header = await page.getByRole("banner").boundingBox();
  const panel = await page.getByRole("complementary").boundingBox();
  const size = page.viewportSize();
  if (!header || !panel || !size) throw new Error("Expected the masthead, reader and viewport");
  const top = header.y + header.height;
  // From 16:10 up the reader stands beside the map, not below it.
  if (panel.x > 1) return { x: panel.x / 2, y: (top + size.height) / 2, height: size.height - top, width: panel.x };
  return { x: size.width / 2, y: (top + panel.y) / 2, height: panel.y - top, width: size.width };
}

/** From the opening drawer to the full list, one step of "More news" at a time. */
export async function openList(page: Page) {
  const drawer = page.locator("[data-detent]");
  const grip = page.getByRole("button", {name: "More news", exact: true});
  await grip.press("Enter");
  await expect(drawer).toHaveAttribute("data-detent", "half");
  await grip.press("Enter");
  await expect(drawer).toHaveAttribute("data-detent", "full");
}

/** Everything about the map that is one tap away: "About this map". */
export async function openAbout(page: Page) {
  await page.getByRole("button", {name: "About this map"}).click();
  const sheet = page.getByRole("dialog", {name: "About this map"});
  await expect(sheet).toBeVisible();
  return sheet;
}
