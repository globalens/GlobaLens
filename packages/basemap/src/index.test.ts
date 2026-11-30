import { readFileSync, readdirSync } from "node:fs";

import { expect, test } from "vitest";

import * as basemap from "./index.ts";

test("the package exports the style, the controller and the pinned files", () => {
  expect(typeof basemap.deepFieldStyle).toBe("function");
  expect(typeof basemap.watchBasemap).toBe("function");
  expect(typeof basemap.pinnedUrls).toBe("function");
  expect(basemap.polygonCode("countries", "RB")).toBe("RI");
});

test("its source runs in a browser: no module of src/ imports a Node built-in", () => {
  const folder = new URL(".", import.meta.url);
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
    const source = readFileSync(new URL(name, folder), "utf8");
    expect(source, name).not.toMatch(/from\s+["']node:/);
  }
});
