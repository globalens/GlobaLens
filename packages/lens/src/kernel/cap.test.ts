import { expect, test } from "vitest";
import { containsRow, createLensCap, decodeUnitVectors } from "@globalens/lens/cap";

type Place = readonly [longitude: number, latitude: number];
const DEG = Math.PI / 180;
const KM_PER_RADIAN = 6371;
const STEP = 1 / 32767;

// Mirror the writer's coordinate convention. The oracle below uses angular coordinates only.
function encode(places: Place[]): [Int16Array, Int16Array, Int16Array] {
  const x = new Int16Array(places.length);
  const y = new Int16Array(places.length);
  const z = new Int16Array(places.length);
  for (const [row, [lon, lat]] of places.entries()) {
    x[row] = Math.round(Math.cos(lon * DEG) * Math.cos(lat * DEG) * 32767);
    y[row] = Math.round(Math.sin(lon * DEG) * Math.cos(lat * DEG) * 32767);
    z[row] = Math.round(Math.sin(lat * DEG) * 32767);
  }
  return [x, y, z];
}

function haversine(a: Place, b: Place): number {
  const halfLat = (b[1] - a[1]) * DEG / 2;
  const halfLon = (b[0] - a[0]) * DEG / 2;
  const h = Math.sin(halfLat) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(halfLon) ** 2;
  return 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function destination([lon, lat]: Place, bearing: number, arc: number): Place {
  const phi = lat * DEG;
  const sinLat = Math.sin(phi) * Math.cos(arc) + Math.cos(phi) * Math.sin(arc) * Math.cos(bearing);
  const nextLat = Math.asin(Math.min(1, Math.max(-1, sinLat)));
  const deltaLon = Math.atan2(
    Math.sin(bearing) * Math.sin(arc) * Math.cos(phi),
    Math.cos(arc) - Math.sin(phi) * Math.sin(nextLat),
  );
  return [lon + deltaLon / DEG, nextLat / DEG];
}

test("decodes signed shard columns into interleaved, normalized float32 rows", () => {
  const vectors = decodeUnitVectors(
    new Int16Array([32767, 0, 0, 23170]), new Int16Array([0, -32767, 0, 23170]), new Int16Array([0, 0, 32767, 0]),
  );
  const diagonal = Math.fround(Math.SQRT1_2);
  expect(vectors).toEqual(new Float32Array([1, 0, 0, 0, -1, 0, 0, 0, 1, diagonal, diagonal, 0]));
  expect(decodeUnitVectors(new Int16Array(), new Int16Array(), new Int16Array())).toHaveLength(0);
});

test("rejects unequal columns and malformed vectors", () => {
  const full = new Int16Array([32767]);
  const zero = new Int16Array(1);
  expect(() => decodeUnitVectors(new Int16Array(), zero, zero)).toThrow(RangeError);
  expect(() => decodeUnitVectors(zero, zero, zero)).toThrow(RangeError);
  expect(() => decodeUnitVectors(full, full, full)).toThrow(RangeError);
  expect(() => decodeUnitVectors(new Int16Array([-32768]), zero, zero)).toThrow(RangeError);
});

test("crosses the date line and longitude wrap, and longitudes meet at the poles", () => {
  for (const [center, near, far] of [
    [[179.95, 0], [-179.95, 0], [-179.5, 0]],
    [[-540.05, 0], [179.95, 0], [178, 0]],
    [[0, 90], [180, 89.9], [0, 89]],
    [[0, -90], [-180, -89.9], [0, -89]],
  ] as const) {
    const cap = createLensCap(center[0], center[1], 25 / KM_PER_RADIAN);
    const vectors = decodeUnitVectors(...encode([near, far]));
    expect(containsRow(cap, vectors, 0)).toBe(true);
    expect(containsRow(cap, vectors, 1)).toBe(false);
  }
});

test("includes the rim and rejects invalid camera coordinates or row indices", () => {
  const cap = createLensCap(0, 0, Math.PI / 2);
  const vectors = decodeUnitVectors(...encode([[90, 0], [91, 0]]));
  expect(containsRow(cap, vectors, 0)).toBe(true);
  expect(containsRow(cap, vectors, 1)).toBe(false);
  const wholeSphere = createLensCap(0, 47, Math.PI);
  expect(containsRow(wholeSphere, decodeUnitVectors(...encode([[180, -47]])), 0)).toBe(true);
  expect(() => containsRow(cap, vectors, -1)).toThrow(RangeError);
  expect(() => containsRow(cap, vectors, 0.5)).toThrow(RangeError);
  expect(() => containsRow(cap, vectors, 2)).toThrow(RangeError);
  expect(() => createLensCap(Infinity, 0, 0.1)).toThrow(RangeError);
  expect(() => createLensCap(0, 91, 0.1)).toThrow(RangeError);
  expect(() => createLensCap(0, 0, NaN)).toThrow(RangeError);
});

test("10,000 seeded caps agree with haversine to the int16 angular step", () => {
  let state = 0x6c656e73;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  for (let i = 0; i < 10_000; i++) {
    const center: Place = [random() * 360 - 180, Math.asin(2 * random() - 1) / DEG];
    const radiusKm = i % 3 === 0 ? 25 : i % 3 === 1 ? 3000 : 25 * (3000 / 25) ** random();
    const radius = radiusKm / KM_PER_RADIAN;
    const cap = createLensCap(...center, radius);
    const bearing = random() * 2 * Math.PI;
    const places = [-2, -0.5, 0, 0.5, 2].map((steps) => destination(center, bearing, radius + steps * STEP));
    places.push(center);
    const vectors = decodeUnitVectors(...encode(places));
    for (const [row, place] of places.entries()) {
      const inside = containsRow(cap, vectors, row);
      const arc = haversine(center, place);
      if (inside !== (arc <= radius)) {
        expect(Math.abs(arc - radius), `seeded cap ${i}, row ${row}`).toBeLessThan(STEP);
      }
      // Only wire rounding gets a full step. Test the decoded position against a much tighter
      // float32 tolerance, including the rows deliberately placed within half a wire step.
      const offset = 3 * row;
      const x = vectors[offset] as number;
      const y = vectors[offset + 1] as number;
      const z = vectors[offset + 2] as number;
      const decoded: Place = [Math.atan2(y, x) / DEG, Math.atan2(z, Math.hypot(x, y)) / DEG];
      const decodedArc = haversine(center, decoded);
      if (inside !== (decodedArc <= radius)) {
        expect(Math.abs(decodedArc - radius), `decoded cap ${i}, row ${row}`).toBeLessThan(2e-7);
      }
    }
    // A wire-quantized point at the reticle centre stays in the smallest aperture at every zoom.
    expect(containsRow(createLensCap(...center, 25 / KM_PER_RADIAN), vectors, places.length - 1)).toBe(true);
  }
});
