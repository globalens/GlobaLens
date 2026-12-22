import { describe, expect, it } from "vitest";
import { angleBetween, easeFlight, easeNudge, flightDuration, LONGEST_FLIGHT_MS, SHORTEST_FLIGHT_MS } from "./flight";

const at = (longitude: number, latitude: number, zoom = 2) => ({longitude, latitude, zoom});

describe("camera flights", () => {
  it("last between 0.8 and 2.4 seconds", () => {
    expect(flightDuration(at(0, 0), at(0, 0))).toBe(SHORTEST_FLIGHT_MS);
    expect(flightDuration(at(0, 0), at(180, 0))).toBe(LONGEST_FLIGHT_MS);
    expect(flightDuration(at(0, 0, 0), at(180, 0, 16))).toBe(LONGEST_FLIGHT_MS);
  });

  it("take longer the farther they go or the more they zoom", () => {
    const times = [1, 10, 40, 90, 170].map(longitude => flightDuration(at(0, 0), at(longitude, 0)));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
    expect(flightDuration(at(0, 0, 2), at(0, 0, 6))).toBeGreaterThan(flightDuration(at(0, 0, 2), at(0, 0, 3)));
  });

  it("measure the short way across the date line", () => {
    expect(angleBetween(at(179, 0), at(-179, 0))).toBeCloseTo(2 * Math.PI / 180, 6);
  });

  it.each([easeFlight, easeNudge])("start at rest, end exactly in place and never overshoot", ease => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    let last = 0;
    for (let i = 1; i <= 100; i++) {
      const next = ease(i / 100);
      expect(next).toBeGreaterThanOrEqual(last);
      expect(next).toBeLessThanOrEqual(1);
      last = next;
    }
  });
});
