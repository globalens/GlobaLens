import type {Map as LibreMap} from "maplibre-gl";
import {expect, test, vi} from "vitest";
import type {CoverageEntry} from "./coverage";
import type {ListedStory} from "./story-point";
import {createTopicPoints as create} from "./topic-points";

vi.mock("./coverage", () => ({vectorsFor:({vectors}: {vectors: Float32Array}) => vectors}));

const NAMES = "deep-field/pm/places";
/** What the lights use of a map: its layers from the lowest to the topmost, their layout, and the drawn lights. */
function fakeMap() {
  let order = ["graticule", NAMES], drawn: GeoJSON.Feature<GeoJSON.Point>[] = [];
  const layout = new Map<string, unknown>();
  const map = {
    addSource() { /* One source, below. */ }, hasImage:() => false, addImage() { /* Nothing to see. */ },
    addLayer({id}: {id: string}, before?: string) { order.splice(before ? order.indexOf(before) : order.length, 0, id); },
    moveLayer(id: string) { order = [...order.filter(other => other !== id), id]; },
    getLayer:(id: string) => order.includes(id) ? {id} : undefined, getLayersOrder:() => order,
    setLayoutProperty(id: string, name: string, value: unknown) { layout.set(id + " " + name, value); },
    getSource:() => ({setData:({features}: GeoJSON.FeatureCollection<GeoJSON.Point>) => { drawn = features; return Promise.resolve(); }}),
    queryRenderedFeatures:() => [...drawn],
  };
  return {map:map as unknown as LibreMap, layout, order:() => order, add:(id: string) => order.push(id),
    lights:() => drawn.map(({geometry}) => geometry.coordinates.map(degrees => Math.round(degrees)))};
}
/** One loaded hour with one headline at 0, 90. */
const entries = [{data:{points:{iv:[1], key:[7]}}, vectors:Float32Array.of(0, 1, 0)}] as unknown as CoverageEntry[];
const away = {longitude:30.5, latitude:50.4};
/** The lights use the place and the identity of a row. */
function createTopicPoints(map: LibreMap) {
  const points = create(map);
  return {...points, update:(loaded: readonly CoverageEntry[], rows: readonly Partial<ListedStory>[] | null) => { points.update(loaded, rows as ListedStory[] | null); }};
}
const moves = "text-variable-anchor-offset";

test("a listed headline has its light, whether its hour is loaded or not", () => {
  const {map, lights} = fakeMap();
  const points = createTopicPoints(map);
  points.update(entries, [{iv:1, key:7}, {iv:2, key:8, place:away}, {iv:3, key:9}]);
  expect(lights()).toEqual([[90, 0], [31, 50]]); // Nothing knows where the last one is.
  expect(points.find({iv:2, key:8})).toEqual(away);
  expect(points.find({iv:3, key:9})).toBeNull();
});

test("a light whose hour is not loaded opens with what the list knows, but a loaded headline of the same place goes first", () => {
  const {map} = fakeMap();
  const points = createTopicPoints(map);
  points.update(entries, [{iv:2, key:8, place:away}]);
  expect(points.pick(0, 0, 6)).toEqual({iv:2, key:8, place:away});
  expect(points.opens({iv:2, key:8})).toEqual({iv:2, key:8, place:away});
  expect(points.opens({iv:3, key:9})).toBeNull();
  points.update(entries, [{iv:2, key:8, place:{longitude:90, latitude:0}}, {iv:1, key:7}]);
  expect(points.pick(0, 0, 6)).toEqual({entry:entries[0], row:0});
});

test("the names give way to the lights of a topic, and go back to their places without one", () => {
  const {map, layout, order, add} = fakeMap();
  const points = createTopicPoints(map);
  points.update(entries, [{iv:1, key:7}]);
  expect(JSON.stringify(layout.get(NAMES + " " + moves))).toContain('"top"');
  expect(order().at(-1)).toBe("listed-room");
  // Another ring has no rows for a moment. The names wait for them.
  points.update(entries, []);
  expect(layout.get(NAMES + " " + moves)).toBeDefined();
  // The finer map comes later, with names of its own.
  add("deep-field/omt/places");
  points.arrange();
  expect(layout.get("deep-field/omt/places " + moves)).toBeDefined();
  expect(order().at(-1)).toBe("listed-room");
  points.update(entries, null);
  expect(layout.get(NAMES + " " + moves)).toBeUndefined();
});
