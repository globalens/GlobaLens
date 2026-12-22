import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { fromWater, nameAt, tileFor } from "./geographic-name";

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

test.each([
  ["South Pacific Ocean", true], ["Gulf of Mexico", true], ["Bay of Bengal", true], ["English Channel", true], ["Lake of the Woods", true],
  ["Lake Michigan", false], ["Hudson Bay", false], ["Great Salt Lake", false], ["Lago Titicaca", false],
] as const)("the heading says %s is water (with the: %s)", (name, article) => expect(fromWater(name)).toEqual({ article }));

test.each(["London, United Kingdom", "Green Bay, United States", "Coral Sea Islands", "Indian Ocean Territories", "British Indian Ocean Territory",
  "US Naval Base Guantanamo Bay", "120 km from Bay City", "Algeria", null])("%s is not water", name => expect(fromWater(name)).toBeNull());
