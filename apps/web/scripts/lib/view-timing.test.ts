import { expect, test } from "vitest";
import { payloads, percentiles } from "./view-timing";

test("hourly title and point Arrow objects share one directory and have separate budgets", () => {
  const sizes = payloads(
    [
      { path: "/data/now.json", encoded: 80, decoded: 100, transferred: 80 },
      {
        path: "/data/live/dt=2026-01-01/hour/p.arrow",
        encoded: 500,
        decoded: 500,
        transferred: 500,
      },
      {
        path: "/data/live/dt=2026-01-01/hour/t.arrow",
        encoded: 400,
        decoded: 400,
        transferred: 400,
      },
      {
        path: "/data/live/dt=2026-01-01/hour/index.json",
        encoded: 60,
        decoded: 80,
        transferred: 0,
      },
    ],
    new Set(["/data/live/dt=2026-01-01/hour/p.arrow"]),
  );
  expect(sizes.points).toEqual({
    encoded: 580,
    decoded: 600,
    requests: 2,
    cached: 0,
  });
  expect(sizes.titles).toEqual({
    encoded: 460,
    decoded: 480,
    requests: 2,
    cached: 1,
  });
});

test("nearest-rank p95 names the nineteenth of twenty sorted pairs", () => {
  expect(percentiles(Array.from({ length: 20 }, (_, i) => 20 - i))).toEqual({
    p50: 10,
    p95: 19,
    max: 20,
  });
});
