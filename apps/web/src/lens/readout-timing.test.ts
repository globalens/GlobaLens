import {expect, test} from "vitest";
import {ReadoutTiming} from "./readout-timing";

test("p95 uses the nearest rank of the last 120 camera samples", () => {
  const series = new ReadoutTiming();
  expect(series.stats()).toBeNull();
  for (let n = 120; n > 0; n--) series.add(n);
  expect(series.stats()).toEqual({count:120, p95:114, last:1});
  for (let n = 0; n < 120; n++) series.add(.25);
  expect(series.stats()).toEqual({count:120, p95:.25, last:.25});
});
