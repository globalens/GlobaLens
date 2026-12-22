import { afterEach, expect, test, vi } from "vitest";
import { restoreNow, setNow, type CustomLayerInterface, type CustomRenderMethodInput, type Map as LibreMap } from "maplibre-gl";
import { createLensCap } from "@globalens/lens/cap";
import type { CoverageEntry } from "./coverage";
import { behindHorizon, FLOATS_PER_PLACE } from "./light-layer";
import { lightLevel } from "./light-ramp";
import { createLights, lightBuffer } from "./lights";
import type { PlaceTotals } from "./place-totals";

afterEach(() => { vi.restoreAllMocks(); restoreNow(); });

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
function mapWith(at: {x: number; y: number} | ((lngLat: [number, number]) => {x: number; y: number})) {
  const layers: CustomLayerInterface[] = [];
  const map = {addLayer:vi.fn((layer: CustomLayerInterface) => { layers.push(layer); }), getLayer:() => layers[0], removeLayer:vi.fn(), triggerRepaint:vi.fn(),
    getZoom:() => 4, getCenter:() => ({lng:0, lat:0}), unproject:() => ({lng:0.05, lat:0}), project:(lngLat: [number, number]) => typeof at === "function" ? at(lngLat) : at};
  /** Draw one frame of a globe (or a flat map) seen from above 0° N 0° E, with the horizon `degrees` away. */
  const frame = (degrees: number, globeness: number) => {
    const gl = new Proxy({}, {get:() => () => ({})}) as WebGL2RenderingContext;
    const input = {shaderData:{variantName:"globe", vertexShaderPrelude:"", define:""},
      defaultProjectionData:{clippingPlane:[0, 0, 1, -Math.cos(degrees * Math.PI / 180)], projectionTransition:globeness}};
    layers[0]?.render(gl, input as unknown as CustomRenderMethodInput);
  };
  return {map:Object.assign(map, {getPixelRatio:() => 1}) as unknown as LibreMap, spies:map, frame};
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

/** Places on the equator, one report each. */
const along = (...longitudes: number[]) => ({ref:{key:"some", rows:longitudes.length}, data:{points:{
  x:Int16Array.from(longitudes, l => Math.round(32767 * Math.cos(l * Math.PI / 180))), y:Int16Array.from(longitudes, l => Math.round(32767 * Math.sin(l * Math.PI / 180))),
  z:new Int16Array(longitudes.length), lang:new Uint16Array(longitudes.length)}}}) as unknown as CoverageEntry;

test("a pointer takes the nearest of the lights in reach, whatever their order", () => {
  for (const order of [[0, 0.1], [0.1, 0]]) {
    const some = along(...order), {map} = mapWith(([longitude]) => ({x:100 + 60 * longitude, y:100}));
    const lights = createLights(map);
    lights.draw([some], createLensCap(0, 0, 0.1), null);
    expect(lights.pick(100, 100, 9)).toEqual({entry:some, row:order.indexOf(0)});
    expect(lights.pick(106, 100, 9)).toEqual({entry:some, row:order.indexOf(0.1)});
  }
});

test("a pointer never finds a place behind the horizon", () => {
  // MapLibre gives the place a position under the pointer whether or not the globe hides it.
  const {map, frame} = mapWith({x:100, y:100});
  const some = along(1), lights = createLights(map);
  lights.draw([some], createLensCap(0, 0, 0.1), null);
  frame(1.5, 1);
  expect(lights.pick(100, 100, 9)).toEqual({entry:some, row:0});
  frame(0.5, 1);
  expect(lights.pick(100, 100, 9)).toBeNull();
  // The flat map hides nothing.
  frame(0.5, 0);
  expect(lights.pick(100, 100, 9)).toEqual({entry:some, row:0});
});

test("the horizon hides what is past it, seen from any side", () => {
  // Above 0° N 90° E, in MapLibre's axes: x to the east, y to the north, z towards 0° N 0° E.
  const horizon = {plane:[1, 0, 0, -Math.cos(80 * Math.PI / 180)] as const, globeness:1};
  const at = (longitude: number, latitude: number) => {
    const l = longitude * Math.PI / 180, p = latitude * Math.PI / 180;
    return behindHorizon(horizon, Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p));
  };
  expect([at(90, 0), at(90, 79), at(11, 0), at(169, 0)]).toEqual([false, false, false, false]);
  expect([at(90, 81), at(9, 0), at(171, 0), at(-90, 0)]).toEqual([true, true, true, true]);
});

test("a frozen clock holds a fade, so that a clip can step through it", () => {
  setNow(1000);
  const lights = createLights(mapWith({x:0, y:0}).map);
  lights.draw([entry], createLensCap(0, 0, 0.1), null);
  vi.spyOn(performance, "now").mockReturnValue(1e9);
  expect(lights.changing()).toBe(true);
  setNow(1700);
  expect(lights.changing()).toBe(false);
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
