import { createLensCap, decodeUnitVectors } from "@globalens/lens/cap";
import { expect, test } from "vitest";
import { FEW_REPORTS, newsTown, TOWN_REPORTS } from "./news-point";

const vector = (longitude: number, latitude: number) => createLensCap(longitude, latitude, 1).center.map(value => Math.round(value * 32767));
/** So many reports at one point, in one language. */
const reports = (longitude: number, latitude: number, count: number, lang = 0) => {
  const [x = 0, y = 0, z = 0] = vector(longitude, latitude), all = (value: number) => new Int16Array(count).fill(value);
  return {vectors:decodeUnitVectors(all(x), all(y), all(z)), languages:new Uint8Array(count).fill(lang)};
};
const ring = createLensCap(-122.3, 37.57, 13 / 6371);
const bay = [reports(-122.3, 37.56, 3), reports(-122.27, 37.75, TOWN_REPORTS - 1), reports(-122.42, 37.77, TOWN_REPORTS), reports(-118.24, 34.05, 900)];

test("a ring with a handful of reports leads to the nearest town that has real news", () => {
  expect(newsTown(bay, ring, null)).toMatchObject({reports:TOWN_REPORTS, longitude:expect.closeTo(-122.42, 2) as number, latitude:expect.closeTo(37.77, 2) as number});
  // The next hour adds to the same town.
  expect(newsTown([...bay, reports(-122.27, 37.75, 1)], ring, null)).toMatchObject({longitude:expect.closeTo(-122.27, 2) as number});
});

test("a town counts the reports of the chosen language only", () => {
  expect(newsTown([...bay, reports(-122.27, 37.75, 60, 4), reports(-122.3, 37.56, 1, 4)], ring, 4)).toMatchObject({reports:60, longitude:expect.closeTo(-122.27, 2) as number});
});

test("a ring with real news, an empty one, and a day without a town have no such offer", () => {
  expect(newsTown([...bay, reports(-122.3, 37.56, FEW_REPORTS - 3)], ring, null)).toBeNull();
  expect(newsTown(bay.slice(1), ring, null)).toBeNull();
  expect(newsTown(bay.slice(0, 2), ring, null)).toBeNull();
});
