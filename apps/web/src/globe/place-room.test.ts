import { expect, test } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import { placeRoom, REACH } from "./place-room";

const rooms = (places: [longitude: number, latitude: number][]) =>
  placeRoom(Float32Array.from(places.flatMap(([longitude, latitude]) => [...createLensCap(longitude, latitude, 0).center])));
/** A square of places, `step` degrees apart around a point. */
const town = (longitude: number, latitude: number, side: number, step: number) => Array.from({length:side * side}, (_, i): [number, number] =>
  [longitude + (i % side - (side - 1) / 2) * step, latitude + (Math.floor(i / side) - (side - 1) / 2) * step]);

test("a crowd on one side of the world leaves a lonely place all its room", () => {
  const alone = rooms([[-165, 0]])[0];
  expect(alone).toBeCloseTo(REACH, 6);
  const all = rooms([[-165, 0], ...town(10, 50, 60, 0.2)]);
  expect(all[0]).toBeCloseTo(REACH, 6);
  expect(all[1 + 30 * 60 + 30]).toBeLessThan(REACH / 10);
});

test("the room falls as places close up, wherever they are", () => {
  for (const [longitude, latitude] of [[0, 0], [179.9, 10], [20, 74], [-90, -45]] as const) {
    const middle = [2, 1, 0.5, 0.25].map(step => rooms(town(longitude, latitude, 15, step))[112] ?? 0);
    middle.reduce((wider, closer) => { expect(closer).toBeLessThan(wider); return closer; });
  }
});

test("neighbours in a crowd get nearly the same room", () => {
  const room = rooms(town(10, 0, 40, 0.3));
  for (let i = 1; i < room.length; i++) if (i % 40) {
    const [a = 0, b = 0] = [room[i - 1], room[i]];
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(1.25);
  }
});

test("an empty window has no rooms", () => { expect(rooms([])).toHaveLength(0); });
