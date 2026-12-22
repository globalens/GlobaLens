import {afterEach, expect, test, vi} from "vitest";
import {indexReadoutOutlets,type ReadoutIndex} from "@globalens/lens/readout";
import {LiveMeter, WORKER_DEADLINE_MS, WORKER_ROWS} from "./live-meter";

const rows = 33_000;
const part = {vectors:new Float32Array(rows * 3).map((_,i) => Number(i % 3 === 0)),
  lang:new Uint8Array(rows), outlet:new Uint32Array(rows).fill(17)};
const origin = {longitude:0, latitude:0, zoom:2, radiusKm:100};
const all = {reports:rows,outlets:1,languages:1};

afterEach(() => { vi.useRealTimers(); });

function setup() {
  const worker = {terminate:vi.fn(), postMessage:vi.fn(), onerror:null as (()=>void) | null,
    onmessage:null as ((e:{data: ReadoutIndex})=>void) | null};
  const present = vi.fn();
  const open = vi.fn(() => worker as unknown as Worker);
  const meter = new LiveMeter([part],present,open);
  return {worker,meter,present,open};
}

test("the fixture window is large enough to take the worker path", () => {
  expect(rows).toBeGreaterThanOrEqual(WORKER_ROWS);
  const small = vi.fn();
  const open = vi.fn();
  const meter = new LiveMeter([{...part, lang:part.lang.subarray(0,10), outlet:part.outlet.subarray(0,10),
    vectors:part.vectors.subarray(0,30)}],small,open);
  meter.read(origin,null,5);
  expect(open).not.toHaveBeenCalled();
  expect(small).toHaveBeenCalledExactlyOnceWith({reports:10,outlets:1,languages:1},5,"page");
  meter.close();
});

test("registration only sends outlets, and a sample that waited for preparation is not timed", () => {
  const {worker,meter,present} = setup();
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith([part.outlet]);
  meter.read(origin,null,null);
  meter.read({...origin,longitude:20},null,15);
  expect(present).not.toHaveBeenCalled();
  worker.onmessage?.({data:indexReadoutOutlets([part.outlet])});
  // The latest camera and language commit as soon as the index arrives, without the wait.
  expect(present).toHaveBeenCalledExactlyOnceWith({reports:0,outlets:0,languages:0},null,"worker");
  expect(worker.terminate).toHaveBeenCalledOnce();
  meter.read(origin,null,20);
  expect(present).toHaveBeenLastCalledWith(all,20,"worker");
  meter.read(origin,8,null);
  expect(present).toHaveBeenLastCalledWith({reports:0,outlets:0,languages:0},null,"worker");
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  meter.close();
});

test("startup failures fall back locally and an abandoned window cannot publish", () => {
  const first = setup();
  first.meter.read(origin,null,12);
  first.worker.onerror?.();
  expect(first.present).toHaveBeenCalledExactlyOnceWith(all,null,"fallback");
  first.meter.read({...origin,radiusKm:120},null,30);
  expect(first.present).toHaveBeenLastCalledWith(all,30,"fallback");
  const next = setup();
  next.meter.read(origin,null,20);
  next.meter.close();
  next.worker.onmessage?.({data:indexReadoutOutlets([part.outlet])});
  expect(next.present).not.toHaveBeenCalled();
  first.meter.close();
});

test("a worker that never answers is replaced by local preparation at the deadline", () => {
  vi.useFakeTimers();
  const {worker,meter,present} = setup();
  meter.read(origin,null,7);
  vi.advanceTimersByTime(WORKER_DEADLINE_MS - 1);
  expect(present).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(present).toHaveBeenCalledExactlyOnceWith(all,null,"fallback");
  expect(worker.terminate).toHaveBeenCalledOnce();
  // A late answer from the terminated worker changes nothing.
  worker.onmessage?.({data:indexReadoutOutlets([part.outlet])});
  expect(present).toHaveBeenCalledOnce();
  meter.close();
});

test("an index that does not match the window, or a worker that cannot start, falls back", () => {
  const mismatched = setup();
  mismatched.meter.read(origin,null,3);
  mismatched.worker.onmessage?.({data:indexReadoutOutlets([part.outlet.subarray(1)])});
  expect(mismatched.present).toHaveBeenCalledExactlyOnceWith(all,null,"fallback");
  mismatched.meter.close();

  const present = vi.fn();
  const meter = new LiveMeter([part],present,() => { throw new Error("Workers are unavailable"); });
  meter.read(origin,null,4);
  expect(present).toHaveBeenCalledExactlyOnceWith(all,4,"fallback");
  meter.close();
});
