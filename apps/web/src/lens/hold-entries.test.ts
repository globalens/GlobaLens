import {createLensCap} from "@globalens/lens/cap";
import {expect,test} from "vitest";
import {countNewer} from "./hold-entries";

const cap = createLensCap(0,0,0.1);
const HERE = [1,0,0], FAR = [0,1,0];
type Report = [iv:number, key:number, lang:number, at:number[]];
const vectors = new WeakMap<object, Float32Array>();
function entry(...reports: Report[]) {
  const made = {data:{points:{
    iv:Uint32Array.from(reports, r => r[0]), key:Uint32Array.from(reports, r => r[1]), lang:Uint8Array.from(reports, r => r[2]),
  }}};
  vectors.set(made, Float32Array.from(reports.flatMap(r => r[3])));
  return made;
}
const count = (shown: ReturnType<typeof entry>[], latest: ReturnType<typeof entry>[], language: number | null = null) =>
  countNewer(shown, latest, cap, language, e => vectors.get(e) as Float32Array);

test("counts the reports in the ring that the shown list does not have", () => {
  const old = entry([2_000_000,1,0,HERE],[2_000_000,2,0,FAR]);
  expect(count([old],[old])).toBe(0);
  expect(count([old],[entry([2_000_001,1,0,HERE],[2_000_001,2,0,FAR],[2_000_001,3,1,HERE]),old])).toBe(2);
});

test("an hour that was packed again is not new", () => {
  const shown = [entry([2_000_000,1,0,HERE]),entry([2_000_001,1,0,HERE])];
  expect(count(shown,[entry([2_000_000,1,0,HERE],[2_000_001,1,0,HERE])])).toBe(0);
});

test("a late feed counts although its reports are older than the newest one shown", () => {
  const english = entry([2_000_001,1,0,HERE]);
  expect(count([english],[english,entry([2_000_000,7,1,HERE])])).toBe(1);
});

test("a report tagged to two places counts once, and a chosen language counts only its own", () => {
  const latest = [entry([2_000_001,4_294_967_295,0,HERE],[2_000_001,4_294_967_295,0,HERE],[2_000_001,4_294_967_294,1,HERE])];
  expect(count([],latest)).toBe(2);
  expect(count([],latest,1)).toBe(1);
});
