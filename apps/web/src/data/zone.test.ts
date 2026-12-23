import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

import { pageZone, pageZoneName } from "./zone";

test("a saved day reads its times in UTC, and the live site on the visitor's own clock", () => {
  expect([pageZone("2026-11-10"), pageZoneName("2026-11-10")]).toEqual(["UTC", "UTC"]);
  expect([pageZone(null), pageZoneName(null)]).toEqual([undefined, "your time"]);
});

// A component that leaves the zone out shows the visitor's clock on a saved day.
test("every component that prints a time asks for the page's zone", () => {
  const source = fileURLToPath(new URL("..", import.meta.url));
  const printed = /formatMoment\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|<(?:Time|ListRow)\s[\s\S]*?\/>/g;
  const calls = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".tsx") && !file.includes(".test."))
    .flatMap(file => [...readFileSync(source + file, "utf8").matchAll(printed)].map(match => `${file}: ${match[0]}`));
  expect(calls.length).toBeGreaterThan(5);
  expect(calls.filter(call => !call.includes("pageZone("))).toEqual([]);
});
