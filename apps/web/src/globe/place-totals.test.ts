import { expect, test } from "vitest";
import type { CoverageEntry } from "./coverage";
import { totalPlaces } from "./place-totals";

const entry = (places: [number, number, number][], lang: number[]) => ({ref:{rows:places.length}, data:{points:{
  x:Int16Array.from(places, p => p[0]), y:Int16Array.from(places, p => p[1]), z:Int16Array.from(places, p => p[2]),
  lang:Uint16Array.from(lang)}}}) as unknown as CoverageEntry;
const east: [number, number, number] = [0, 32767, 0], north: [number, number, number] = [0, 0, 32767], south: [number, number, number] = [0, 0, -32767];

test("adds up a place's reports over every file of the window", () => {
  const totals = totalPlaces([entry([east, north, east], [0, 0, 1]), entry([south, east], [1, 0])], null);
  expect([...totals.reports]).toEqual([3, 1, 1]);
  expect(totals.most).toBe(3);
  expect([...totals.vectors]).toEqual([0, 1, 0, 0, 0, 1, 0, 0, -1]);
  expect([totals.entry[2], totals.row[2]]).toEqual([1, 0]);
});

test("a language counts only its own reports", () => {
  const entries = [entry([east, north, east], [0, 0, 1]), entry([south, east], [1, 0])];
  const totals = totalPlaces(entries, 1);
  expect([...totals.reports]).toEqual([1, 1]);
  expect([totals.entry[0], totals.row[0]]).toEqual([0, 2]);
  expect(totalPlaces(entries, 9).reports).toHaveLength(0);
});
