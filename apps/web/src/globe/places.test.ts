import { expect, test } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import { searchPlaces, zoneAnchor, nearbyCity } from "./places";
import { formatCoordinates, nearestNewsPoint } from "./news-point";

test("place search accepts accents, city and country names, and excludes blank queries", () => {
  expect(searchPlaces(" ")).toEqual([]);
  expect(searchPlaces("sao paulo")[0]?.name).toContain("São Paulo");
  expect(searchPlaces("Japan")[0]?.name).toBe("Japan");
  expect(searchPlaces("Tokyo")[0]?.longitude).toBeCloseTo(139.75, 0);
});

test("time zones locate both hemispheres and half-hour zones without device location", () => {
  for (const [zone, lat, lon] of [
    ["America/Los_Angeles",34,-118], ["Australia/Sydney",-34,151], ["Asia/Kolkata",23,88],
    ["Europe/Kyiv",50,30], ["Pacific/Auckland",-37,175], ["Asia/Tokyo",36,140],
  ] as const) {
    const anchor = zoneAnchor(zone, 0);
    expect(Math.abs(anchor.latitude - lat)).toBeLessThan(2);
    expect(Math.abs(anchor.longitude - lon)).toBeLessThan(2);
  }
});

test("the closest published point crosses the date line, respects language and handles an empty day", () => {
  const rad = (deg: number) => deg * Math.PI / 180;
  const vectors = Float32Array.from([130, -179].flatMap(lon => [Math.cos(rad(lon)),Math.sin(rad(lon)),0]));
  const batches = [{ vectors, languages: Uint8Array.of(1, 2) }];
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, null)?.longitude).toBeCloseTo(-179);
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, 1)?.longitude).toBeCloseTo(130);
  const ring = createLensCap(179, 0, rad(5));
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, null, ring)?.longitude).toBeCloseTo(130);
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, 2, ring)).toBeNull();
  expect(nearestNewsPoint([], {latitude:0,longitude:0}, null)).toBeNull();
});

test("coastal news points have a local name even where a small-scale land polygon misses the city", () => {
  expect(nearbyCity(-73.98,40.76)?.name).toContain("New York");
  expect(nearbyCity(174.73,-36.85)?.name).toContain("Auckland");
  expect(nearbyCity(-144,0)).toBeNull();
});

test("coordinates identify both hemispheres for points outside the city catalogue", () => {
  expect(formatCoordinates(20, 30)).toBe("20.00° N 30.00° E");
  expect(formatCoordinates(-45.123, -144.567)).toBe("45.12° S 144.57° W");
});
