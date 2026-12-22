import { describe, expect, it } from "vitest";
import { angleBetween, easeFlight, easeNudge, flightCurve, flightDuration, LONGEST_FLIGHT_MS, SHORTEST_FLIGHT_MS } from "./flight";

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

  /** The widest view of MapLibre's flight path, over the view at the start. */
  function widest(from: ReturnType<typeof at>, to: ReturnType<typeof at>, curve: number, span: number) {
    const size = (p: ReturnType<typeof at>) => 2 ** p.zoom / Math.cos(p.latitude * Math.PI / 180);
    const w1 = span * size(from) / size(to), u1 = angleBetween(from, to) * 512 * size(from) / (2 * Math.PI), rho2 = curve ** 2;
    const b = (w1 ** 2 - span ** 2 + (rho2 * u1) ** 2) / (2 * span * rho2 * u1);
    const c = (w1 ** 2 - span ** 2 - (rho2 * u1) ** 2) / (2 * w1 * rho2 * u1);
    const ends = Math.max(1, w1 / span);
    // Both ends slope away from the top only when the path climbs and then descends.
    return b > 0 && c < 0 ? Math.max(ends, Math.hypot(b, 1)) : ends;
  }

  it("never make the globe look smaller than it did at first", () => {
    const floor = {zoom:1.9, latitude:20};
    const size = (p: {zoom: number; latitude: number}) => 2 ** p.zoom / Math.cos(p.latitude * Math.PI / 180);
    for (const zoom of [1.9, 2.4, 4, 9]) for (const target of [1.9, 3, 5, 12]) for (const longitude of [2, 40, 170]) {
      const from = at(0, 20, zoom), to = at(longitude, 20, target);
      const curve = flightCurve(from, to, floor, 1400);
      expect(curve).toBeLessThanOrEqual(1.42);
      if (curve > 0) expect(widest(from, to, curve, 1400)).toBeLessThanOrEqual(size(from) / size(floor) + 1e-6);
    }
    // MapLibre's own limit lets the globe shrink here.
    const from = at(0, 20, 1.9), to = at(105, 20, 1.9);
    expect(flightCurve(from, to, floor, 1400)).toBe(0);
    const path = angleBetween(from, to) * 512 * size(from) / (2 * Math.PI);
    expect(widest(from, to, Math.sqrt(2 * 1400 / path), 1400)).toBeGreaterThan(1.4);
  });

  it("rise over a long way between two close views", () => {
    expect(flightCurve(at(0, 50, 6), at(140, 35, 6), {zoom:2, latitude:35}, 1400)).toBeGreaterThan(0.5);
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
