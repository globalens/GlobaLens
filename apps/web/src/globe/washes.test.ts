import type { Map as MapLibre } from "maplibre-gl";
import { expect, test, vi } from "vitest";
import { createWashes } from "./washes";

const square = (x: number, y: number, half: number) => [
  [x-half,y-half], [x+half,y-half], [x+half,y+half], [x-half,y+half], [x-half,y-half],
];
const ring = (id: string, rings: number[][][], layer = "countries") => ({
  id, sourceLayer: layer, geometry: { type: "Polygon", coordinates: rings },
});
const entries = (rows: [number, string, number][]) => [{data:{areas:{
  kind:Uint8Array.from(rows.map(r=>r[0])),code:rows.map(r=>r[1]),
  lang:new Uint8Array(rows.length), n:Uint32Array.from(rows.map(r=>r[2])),
}}}];
function setup(candidates = [ring("RI",[square(0,0,20)])], centers: typeof candidates = []) {
  const map = {
    getSource: vi.fn(() => ({})), addLayer: vi.fn(), setFeatureState: vi.fn(), removeFeatureState: vi.fn(),
    getCenter: () => ({lng:0}), project: ([x,y]: [number,number]) => ({x,y}),
    queryRenderedFeatures: vi.fn((region: number[] | number[][]) => typeof region[0] === "number" ? centers : candidates),
  };
  return {map, washes:createWashes(map as unknown as MapLibre)};
}

test("folds aliases onto one wash, sets only changed counts and clears older coverage", () => {
  const {map,washes}=setup();
  washes.update(entries([[1,"RB",2],[1,"RI",4],[5,"X01",3],[0,"",100]]));
  expect(map.addLayer).toHaveBeenCalledTimes(2);
  expect(map.setFeatureState.mock.calls).toEqual([
    [{source:"geo",sourceLayer:"countries",id:"RI"},{count:6}],
    [{source:"geo",sourceLayer:"adm1",id:"X01"},{count:3}],
  ]);
  washes.update(entries([[1,"RI",6]]));
  expect(map.setFeatureState).toHaveBeenCalledTimes(2);
  expect(map.removeFeatureState).toHaveBeenCalledWith({source:"geo",sourceLayer:"adm1",id:"X01"},"count");
});

test("uses the circle, includes a tangent and deduplicates visible tile fragments", () => {
  const touches = ring("RI",[square(6,0,1)]);
  const corner = ring("XX",[square(5,5,.5)]);
  const {washes}=setup([corner,touches,touches]);
  washes.update(entries([[1,"RB",1],[1,"RI",2],[1,"XX",1]]));
  expect(washes.touched([0,0],5)).toEqual([{kind:1,code:"RB"},{kind:1,code:"RI"}]);
});

test("a cap enclosed by a polygon uses MapLibre's point hit; a lake excludes its interior", () => {
  const mainland = ring("XX",[square(0,0,10)]);
  const hole = ring("LAKE",[square(0,0,10), square(0,0,2)]);
  const {washes}=setup([mainland,hole],[mainland]);
  washes.update(entries([[1,"XX",1],[1,"LAKE",1]]));
  expect(washes.touched([0,0],1)).toEqual([{kind:1,code:"XX"}]);
  expect(washes.touched([0,0],2)).toEqual([{kind:1,code:"LAKE"},{kind:1,code:"XX"}]);
});

test("a touched ADM1 polygon returns original kind 2 and 5 filters separately", () => {
  const boundary=ring("X01",[square(0,0,20)],"adm1");
  const {washes}=setup([boundary],[boundary]);
  washes.update(entries([[2,"X01",1],[5,"X01",1],[1,"X01",1]]));
  expect(washes.touched([0,0],1)).toEqual([{kind:2,code:"X01"},{kind:5,code:"X01"}]);
});

test("a touched area keeps its human-readable boundary name alongside the publisher code", () => {
  const region = {...ring("UKE4", [square(0,0,5)], "adm1"), properties:{name:"Greater London"}};
  const {washes} = setup([region], [region]);
  washes.update(entries([[5,"UKE4",1]]));
  expect(washes.touched([0,0],1)).toEqual([{kind:5,code:"UKE4",name:"Greater London"}]);
});
