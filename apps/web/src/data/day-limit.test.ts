import { afterEach, expect, test, vi } from "vitest";

import { dayFetch, DayLimit, withinDayLimit } from "./day-limit";
import { readSharedPass } from "./point-window";

vi.mock("./hosts", () => ({ SAVED_DAY: "2026-11-10", SITE_HOSTS: { production: null, preview: null } }));
afterEach(() => vi.unstubAllGlobals());

const answer = (status: number) => new Response(null, { status });

test("only a saved day's 429 means that its reads are used up", () => {
  expect(() => withinDayLimit(answer(429), "2026-11-10")).toThrow(DayLimit);
  // On the live site 429 is a passing refusal, and trying again can work.
  expect(withinDayLimit(answer(429), null).status).toBe(429);
  for (const status of [200, 206, 404, 503]) expect(withinDayLimit(answer(status), "2026-11-10").status).toBe(status);
});

test("a saved day reads a whole file at its static address, and a piece of one where ranges are answered", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL) => { asked.push(String(url)); return answer(200); });
  const file = `titles/${"ab".repeat(16)}.arrow`, live = `https://site.example/data/live/dt=2026-11-10/${file}`;
  await dayFetch(new URL(live));
  await dayFetch(live, { headers: { Range: "bytes=0-9" } });
  await dayFetch("https://site.example/data/now.json");
  expect(asked).toEqual([`https://site.example/data/day/2026-11-10/${file}`, live, "https://site.example/data/now.json"]);
});

test("the reader's own requests carry it", async () => {
  vi.stubGlobal("fetch", async () => answer(429));
  await expect(dayFetch("https://site.example/data/live/x")).rejects.toThrow(DayLimit);
  const key = `live/dt=2026-11-10/manifest/${"ab".repeat(16)}.json`;
  await expect(readSharedPass("https://site.example/data/", key, new AbortController().signal)).rejects.toThrow(DayLimit);
});
