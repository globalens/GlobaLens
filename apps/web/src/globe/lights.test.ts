import { afterEach, expect, test, vi } from "vitest";
import type { CustomLayerInterface, Map as LibreMap } from "maplibre-gl";
import { createLensCap } from "@globalens/lens/cap";
import type { CoverageEntry } from "./coverage";
import { FLOATS_PER_PLACE } from "./light-layer";
import { lightLevel } from "./light-ramp";
import { createLights, lightBuffer } from "./lights";
import type { PlaceTotals } from "./place-totals";

afterEach(() => { vi.restoreAllMocks(); });

const totals = (places: [key: number, reports: number][], room = 0.5): PlaceTotals => ({
  keys:Float64Array.from(places, p => p[0]), reports:Uint32Array.from(places, p => p[1]),
  vectors:Float32Array.from(places.flatMap(() => [1, 0, 0])), entry:new Uint16Array(places.length), row:new Uint32Array(places.length),
  room:new Float32Array(places.length).fill(room), most:Math.max(0, ...places.map(p => p[1])),
});
const change = (buffer: Float32Array, place: number) => [...buffer.subarray(place * FLOATS_PER_PLACE + 5, place * FLOATS_PER_PLACE + 9)];
const roomOf = (buffer: Float32Array, place: number) => [...buffer.subarray(place * FLOATS_PER_PLACE + 9, (place + 1) * FLOATS_PER_PLACE)];

test("a place in both windows goes straight from one level to the next, and the others fade", () => {
  const first = lightBuffer(new Float32Array(), new Float64Array(), 1, totals([[1, 100], [2, 10]]));
  expect(change(first.buffer, 0)).toEqual([1, 0, 1, 1]);
  const next = lightBuffer(first.buffer, first.keys, 1, totals([[2, 100], [3, 1]]));
  expect([...next.keys]).toEqual([2, 3, 1]);
  const [ten, one] = [Math.fround(lightLevel(10, 100)), Math.fround(lightLevel(1, 100))];
  expect(change(next.buffer, 0)).toEqual([ten, 1, 1, 1]);
  expect(change(next.buffer, 1)).toEqual([one, 0, one, 1]);
  expect(change(next.buffer, 2)).toEqual([1, 1, 1, 0]);
  // Once it has faded out it takes no more room.
  expect([...lightBuffer(next.buffer, next.keys, 1, totals([[2, 100]])).keys]).toEqual([2, 3]);
});

test("a change in the middle of another starts from what is on screen", () => {
  const first = lightBuffer(new Float32Array(), new Float64Array(), 1, totals([[1, 100]]));
  const half = lightBuffer(first.buffer, first.keys, 0.5, totals([[1, 100]]));
  expect(change(half.buffer, 0)).toEqual([1, 0.5, 1, 1]);
});

test("when neighbours arrive, a place gives up its room gradually", () => {
  const alone = lightBuffer(new Float32Array(), new Float64Array(), 1, totals([[1, 1]], 0.5));
  expect(roomOf(alone.buffer, 0)).toEqual([0.5, 0.5]);
  const crowded = lightBuffer(alone.buffer, alone.keys, 1, totals([[1, 1], [2, 1]], 0.25));
  expect(roomOf(crowded.buffer, 0)).toEqual([0.5, 0.25]);
  const half = lightBuffer(crowded.buffer, crowded.keys, 0.5, totals([[2, 1]], 0.25));
  // The place that leaves keeps the room it had on screen.
  expect(roomOf(half.buffer, 1)).toEqual([0.375, 0.375]);
});

const entry = {ref:{key:"one", rows:2}, data:{points:{x:Int16Array.of(32767, 0), y:Int16Array.of(0, 32767), z:Int16Array.of(0, 0), lang:Uint16Array.of(0, 1)}}} as unknown as CoverageEntry;
function mapWith(at: {x: number; y: number}) {
  const layers: CustomLayerInterface[] = [];
  const map = {addLayer:vi.fn((layer: CustomLayerInterface) => { layers.push(layer); }), getLayer:() => layers[0], removeLayer:vi.fn(), triggerRepaint:vi.fn(),
    getZoom:() => 4, getCenter:() => ({lng:0, lat:0}), unproject:() => ({lng:0.05, lat:0}), project:() => at};
  return {map:map as unknown as LibreMap, spies:map};
}

test("the lights sit under the grid and the labels, and leave with the map", () => {
  const {map, spies} = mapWith({x:0, y:0});
  const lights = createLights(map);
  expect(spies.addLayer).toHaveBeenCalledWith(expect.objectContaining({id:"city-lights", type:"custom"}), "graticule");
  lights.destroy();
  expect(spies.removeLayer).toHaveBeenCalledWith("city-lights");
});

test("a pointer near a light finds one of its reports, and only in the selected language", () => {
  const {map} = mapWith({x:104, y:100});
  const lights = createLights(map);
  expect(lights.pick(100, 100, 6)).toBeNull();
  lights.draw([entry], createLensCap(0, 0, 0.1), null);
  expect(lights.pick(100, 100, 6)).toEqual({entry, row:0});
  expect(lights.pick(60, 100, 6)).toBeNull();
  expect(lights.changing()).toBe(true);
  lights.draw([entry], createLensCap(0, 0, 0.1), 1);
  expect(lights.pick(100, 100, 6)).toBeNull();
});

test("an answering light keeps the map drawing until it is at rest", () => {
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const {map, spies} = mapWith({x:0, y:0});
  const lights = createLights(map);
  spies.triggerRepaint.mockClear();
  lights.answer({entry, row:1});
  expect(spies.triggerRepaint).toHaveBeenCalledOnce();
  expect(lights.changing()).toBe(true);
  now += 10_000;
  expect(lights.changing()).toBe(false);
  lights.destroy();
});

test("a fade ends, and with reduced motion there is none", () => {
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const cap = createLensCap(0, 0, 0.1);
  const lights = createLights(mapWith({x:0, y:0}).map);
  lights.draw([entry], cap, null);
  expect(lights.changing()).toBe(true);
  now += 700;
  expect(lights.changing()).toBe(false);
  const still = createLights(mapWith({x:0, y:0}).map, () => true);
  still.draw([entry], cap, null);
  expect(still.changing()).toBe(false);
});
