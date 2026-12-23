import { afterEach, expect, test, vi } from "vitest";

import { dayFetch } from "./day-limit";

vi.mock("./hosts", () => ({ SAVED_DAY: null, SITE_HOSTS: { production: null, preview: null } }));
afterEach(() => vi.unstubAllGlobals());

test("the live site asks for a file at the address its manifest names", async () => {
  const asked: unknown[] = [];
  vi.stubGlobal("fetch", async (...request: unknown[]) => { asked.push(request); return new Response(null); });
  const live = new URL(`https://data.example/live/dt=2026-11-10/titles/${"ab".repeat(16)}.arrow`);
  const init = { redirect: "error" } as const;
  await dayFetch(live, init);
  expect(asked).toEqual([[live, init]]);
});
