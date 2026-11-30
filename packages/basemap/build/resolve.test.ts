import { describe, expect, test } from "vitest";

import { findBuild, newestBuild } from "./resolve.ts";

// Shaped on https://build-metadata.protomaps.dev/builds.json as read on 2026-11-29.
const BUILDS = [
  { key: "20260722.pmtiles", size: 136951449547, md5sum: "x", b3sum: "13bd", uploaded: "2026-07-22T09:02:04Z", version: "4.15.0" },
  { key: "20261128.pmtiles", size: 139880671471, md5sum: "y", b3sum: "d78a", uploaded: "2026-11-28T09:04:58Z", version: "4.15.2" },
  { key: "20261124.pmtiles", size: 139733387110, md5sum: "z", b3sum: "caef", uploaded: "2026-11-24T09:10:14Z", version: "4.15.2" },
  { key: "20230918.pmtiles", size: 114683195425, uploaded: "2023-09-18T11:02:48Z", version: "0.0.0" },
];

describe("newestBuild", () => {
  test("takes the newest daily build of basemap schema 4, whatever the list's order", () => {
    expect(newestBuild(BUILDS)).toEqual({ key: "20261128.pmtiles", version: "4.15.2", size: 139880671471, b3sum: "d78a" });
  });

  test("never takes a build of another schema major, which the style would not understand", () => {
    const list = [...BUILDS, { key: "20261201.pmtiles", size: 1, uploaded: "2026-12-01T09:00:00Z", version: "5.0.0" }];
    expect(newestBuild(list).key).toBe("20261128.pmtiles");
  });

  test("skips entries that are not daily builds", () => {
    const list = [...BUILDS, { key: "../20991231.pmtiles", size: 1, version: "4.15.2" }, { key: "20991231.mbtiles", size: 1, version: "4.15.2" }];
    expect(newestBuild(list).key).toBe("20261128.pmtiles");
  });

  test("refuses a list it cannot read, or one with no usable build", () => {
    expect(() => newestBuild({ builds: [] })).toThrow(/list/);
    expect(() => newestBuild([])).toThrow(/no daily build/);
  });
});

describe("findBuild", () => {
  test("finds the build pins.json names, so a pull request can rebuild the pinned file", () => {
    expect(findBuild(BUILDS, "20261124.pmtiles")).toEqual({ key: "20261124.pmtiles", version: "4.15.2", size: 139733387110, b3sum: "caef" });
  });

  test("says so when the build is gone (daily builds are kept for a week, then one per patch version)", () => {
    expect(() => findBuild(BUILDS, "20261101.pmtiles")).toThrow(/20261101\.pmtiles is no longer listed/);
  });
});
