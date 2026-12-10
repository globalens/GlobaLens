import {expect, test, vi} from "vitest";
import {indexReadoutOutlets,type ReadoutIndex} from "@globalens/lens/readout";
import {LiveMeter} from "./live-meter";

const rows = 33_000;
const part = {vectors:new Float32Array(rows * 3).map((_,i) => Number(i % 3 === 0)),
  lang:new Uint8Array(rows), outlet:new Uint32Array(rows).fill(17)};
const origin = {longitude:0, latitude:0, zoom:2, radiusKm:100};

function setup() {
  const worker = {terminate:vi.fn(), postMessage:vi.fn(), onerror:null as (()=>void) | null,
    onmessage:null as ((e:{data: ReadoutIndex})=>void) | null};
  const present = vi.fn();
  const meter = new LiveMeter([part],present,() => worker as unknown as Worker);
  return {worker,meter,present};
}

test("registration only sends outlets, then the latest camera and language commit immediately", () => {
  const {worker,meter,present} = setup();
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith([part.outlet]);
  meter.read(origin,null,null);
  meter.read({...origin,longitude:20},null,15);
  expect(present).not.toHaveBeenCalled();
  worker.onmessage?.({data:indexReadoutOutlets([part.outlet])});
  expect(present).toHaveBeenCalledExactlyOnceWith({reports:0,outlets:0,languages:0},15);
  meter.read(origin,null,20);
  expect(present).toHaveBeenLastCalledWith({reports:rows,outlets:1,languages:1},20);
  meter.read(origin,8,null);
  expect(present).toHaveBeenLastCalledWith({reports:0,outlets:0,languages:0},null);
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  meter.close();
});

test("startup failures fall back locally and an abandoned window cannot publish", () => {
  const first = setup();
  first.meter.read(origin,null,12);
  first.worker.onerror?.();
  expect(first.present).toHaveBeenCalledExactlyOnceWith({reports:rows,outlets:1,languages:1},12);
  const next = setup();
  next.meter.read(origin,null,20);
  next.meter.close();
  next.worker.onmessage?.({data:indexReadoutOutlets([part.outlet])});
  expect(next.present).not.toHaveBeenCalled();
  first.meter.close();
});
