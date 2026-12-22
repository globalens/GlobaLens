import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { nameAt, tileFor } from "./geographic-name";

test.each([
  [120, 90, "North Pole"],
  [-50, -90, "South Pole"],
  [-144, -28, "South Pacific Ocean"],
  [201, -28, "South Pacific Ocean"],
  [179.95, -35, "South Pacific Ocean"],
  [-179.95, -35, "South Pacific Ocean"],
  [65, 15, "Arabian Sea"],
  [2, 39, "Balearic Sea"],
  [148, -25, "Australia"],
  [4, 24, "Algeria"],
  [-87, 44, "Lake Michigan"],
  [2.3, 48.85, "France"],
  [0, -89, "Antarctica"],
  [-130.1, -25.07, "Pitcairn Islands"],
] as const)("the local atlas names %f° longitude, %f° latitude", (longitude, latitude, name) => {
  const atlas = new URL("../../public/" + tileFor(longitude, latitude), import.meta.url);
  expect(nameAt(JSON.parse(readFileSync(atlas, "utf8")), longitude, latitude)).toBe(name);
});
