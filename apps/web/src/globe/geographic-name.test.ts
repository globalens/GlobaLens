import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { fromWater, nameAt, tileFor, viewName } from "./geographic-name";

afterEach(() => vi.unstubAllGlobals());
/** The site's own static files. */
const files = async (path: Parameters<typeof fetch>[0]) => new Response(readFileSync(new URL("../../public" + String(path), import.meta.url)));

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
  "US Naval Base Guantanamo Bay", "120 km south of Bay City", "Algeria", null])("%s is not water", name => expect(fromWater(name)).toBeNull());

test("a ring is named after a place inside it, also when that is only a town", async () => {
  const read = vi.fn<typeof fetch>(files);
  vi.stubGlobal("fetch", read);
  // The owner's ring: San Francisco is 24 km away, and San Mateo lies in it.
  expect(await viewName(-122.3, 37.57, 13)).toMatchObject({name:"San Mateo, United States", km:expect.closeTo(3.2, 1) as number, point:false});
  expect(await viewName(-122.3, 37.57, 40)).toMatchObject({name:"San Francisco, United States", point:false});
  expect(read.mock.calls.map(([path]) => path)).toEqual(["/place-names/towns.json"]);
});

test("a ring that holds no known place says where it stands, by a place outside", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(files));
  expect(await viewName(-122.42, 37.6, 5)).toEqual({name:"19 km south of San Francisco, United States", km:0, point:true});
  expect(await viewName(139.6, 35.9, 4)).toMatchObject({name:"7 km west of Saitama, Japan", point:true});
  // The names of seas say where a ring stands, however small it is.
  expect(await viewName(-144, -28, 13)).toEqual({name:"South Pacific Ocean", km:0, point:false});
  expect(await viewName(4, 24, 400)).toEqual({name:"Algeria", km:0, point:false});
});

test("without the towns and the seas a ring still says where it stands", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline")));
  vi.resetModules();
  const {viewName:fresh} = await import("./geographic-name");
  expect(await fresh(-122.3, 37.57, 13)).toMatchObject({name:"24 km south-east of San Francisco, United States", point:true});
  expect(await fresh(-144, -28, 2500)).toMatchObject({name:expect.stringMatching(/^[\d,]+ km (north|south|east|west)[a-z-]* of /) as string, point:true});
});
