// What a deployed site must answer before it counts as up: pages, headers, script policy, map
// ranges, headline ranges and the age of its data. scripts/smoke.ts runs it against an address.
// It reads only what any visitor can, and it needs no key.
import { PINS } from "../../../../packages/basemap/src/pins.ts";
import { checkPage } from "./csp.ts";

export interface Target {
  /** The site's origin, no trailing slash. */
  site: string;
  /** The data plane's base, with a trailing slash; null when the site has none configured yet. */
  data: string | null;
  /** The hosts the build's script policy lets a page connect to. */
  connect: readonly string[];
  /** The commit the build came from; checked when given. */
  commit?: string | undefined;
  /** A saved day, which must be the one shown; or null for a site that updates. */
  savedDay: string | null;
  /** For a site that updates: how old the newest interval may be. */
  maxAgeMinutes: number;
}

export interface Check {
  name: string;
  problem: string | null;
  /** True when a failure is about the news and not the site: another version would fail it too. */
  news?: true;
}

type Get = (url: string, init?: RequestInit) => Promise<Response>;

const PAGES = ["/", "/stats", "/cost", "/attributions", "/privacy"];
const HEADERS: [string, RegExp][] = [
  ["strict-transport-security", /^max-age=\d{8,}/],
  ["x-content-type-options", /^nosniff$/],
  ["referrer-policy", /^strict-origin-when-cross-origin$/],
  ["content-security-policy", /frame-ancestors 'none'/],
  ["content-security-policy-report-only", /require-trusted-types-for 'script'/],
];

// Cloudflare turns away the default agents of common libraries (its Browser Integrity Check).
const AGENT = "Mozilla/5.0 (compatible; site-smoke-test/1.0)";

class Problem extends Error {}
const must = (condition: boolean, problem: string) => {
  if (!condition) throw new Problem(problem);
};

export async function smoke(target: Target, get: Get = fetch, nowMs = Date.now()): Promise<Check[]> {
  const checks: Check[] = [];
  const ask = (url: string, headers: Record<string, string> = {}) =>
    get(url, { headers: { "User-Agent": AGENT, ...headers }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000) });
  const check = async (name: string, run: () => Promise<void>, about: { news?: true } = {}) => {
    try {
      await run();
      checks.push({ name, problem: null, ...about });
    } catch (error) {
      checks.push({ name, problem: error instanceof Error ? error.message : String(error), ...about });
    }
  };

  let front = "";
  for (const path of PAGES) {
    await check(`page ${path}`, async () => {
      const response = await ask(target.site + path);
      must(response.status === 200, `status ${response.status}`);
      must(/^text\/html/.test(response.headers.get("content-type") ?? ""), "not an HTML page");
      const html = await response.text();
      if (path === "/") front = html;
      const missing = HEADERS.filter(([name, value]) => !value.test(response.headers.get(name) ?? "")).map(([name]) => name);
      must(missing.length === 0, `wrong or missing header: ${missing.join(", ")}`);
      const policy = checkPage(html, target.connect);
      must(policy.length === 0, policy.join("; "));
    });
  }
  await check("an unknown address", async () => {
    const response = await ask(`${target.site}/no-such-page`);
    must(response.status === 404, `status ${response.status}, expected 404`);
  });
  const { commit, data, savedDay } = target;
  if (commit) await check("the build", async () => must(front.includes(commit), `the front page is not from ${commit}`));

  if (savedDay) {
    await check("the saved day on the page", async () => {
      must(front.includes(`data-saved="${savedDay}"`), `the front page does not name ${savedDay}`);
      const robots = (await ask(`${target.site}/`)).headers.get("x-robots-tag") ?? "";
      must(robots.includes("noindex"), "search engines are not told to stay away");
    });
  }
  if (!data) return checks;

  let pointer: { manifest: string } | undefined;
  let newest = NaN;
  await check(savedDay ? "the saved day in the data" : "the news it points to", async () => {
    const response = await ask(`${data}now.json`);
    must(response.status === 200, `now.json: status ${response.status}`);
    const doc = (await response.json()) as { manifest: string; streams: Record<string, { stamp: string } | null> };
    pointer = doc; // the later checks follow it whatever its age
    newest = Math.max(...Object.values(doc.streams).map((stream) => (stream ? Date.parse(stream.stamp) : -Infinity)));
    must(Number.isFinite(newest), "now.json names no interval");
    if (savedDay) must(new Date(newest).toISOString().startsWith(savedDay), `the data is from ${new Date(newest).toISOString()}`);
  });
  if (!savedDay && Number.isFinite(newest)) {
    await check("fresh data", async () => {
      const minutes = Math.floor((nowMs - newest) / 60_000);
      must(minutes <= target.maxAgeMinutes, `the newest interval is ${minutes} minutes old, over ${target.maxAgeMinutes}`);
    }, { news: true });
  }

  const ranged = async (url: string, start: number, end: number, size: number) => {
    // A browser on the site's origin sends no Origin for its own data, and one for another host.
    const other = new URL(url).origin !== new URL(target.site).origin;
    const response = await ask(url, { Range: `bytes=${start}-${end}`, ...(other ? { Origin: target.site } : {}) });
    must(response.status === 206, `status ${response.status} to a byte range, expected 206`);
    if (other) {
      const allowed = response.headers.get("access-control-allow-origin");
      must(allowed === target.site || allowed === "*", "the site may not read this file (no CORS header)");
    }
    const range = response.headers.get("content-range");
    must(range === `bytes ${start}-${end}/${size}`, `content-range is ${range}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    must(bytes.length === end - start + 1, `${bytes.length} bytes, expected ${end - start + 1}`);
    return bytes;
  };
  for (const [name, pin] of [["basemap", PINS.basemap], ["place outlines", PINS.geo]] as const) {
    await check(`map ranges: ${name}`, async () => {
      const head = await ranged(data + pin.key, 0, 126, pin.bytes);
      must(new TextDecoder().decode(head.subarray(0, 7)) === "PMTiles" && head[7] === 3, "not a PMTiles file");
      await ranged(data + pin.key, pin.bytes - 1000, pin.bytes - 1, pin.bytes);
    });
  }
  await check("headline ranges", async () => {
    must(pointer !== undefined, "there is no pointer to follow");
    const manifest = (await (await ask(data + (pointer as { manifest: string }).manifest)).json()) as {
      hour: string | null;
      open: { titles: TitleIndex }[];
    };
    const ref = await firstTitles(manifest, async (key) => (await ask(data + key)).json());
    must(ref !== null, "the edition names no headlines");
    const { key, bytes } = ref as Ref;
    await ranged(data + key, 1, Math.min(200, bytes - 1), bytes);
  });
  return checks;
}

interface Ref {
  key: string;
  bytes: number;
}
interface TitleIndex {
  cells: Record<string, Ref>;
  country: Ref | null;
}

async function firstTitles(
  manifest: { hour: string | null; open: { titles: TitleIndex }[] },
  read: (key: string) => Promise<unknown>,
): Promise<Ref | null> {
  const pick = (index: TitleIndex) => Object.values(index.cells)[0] ?? index.country;
  for (const unit of manifest.open) {
    const ref = pick(unit.titles);
    if (ref) return ref;
  }
  if (!manifest.hour) return null;
  const { hours } = (await read(manifest.hour)) as { hours: { titles: Ref }[] };
  for (const hour of [...hours].reverse()) {
    const ref = pick((await read(hour.titles.key)) as TitleIndex);
    if (ref) return ref;
  }
  return null;
}
