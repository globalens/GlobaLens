import { describe, expect, test } from "vitest";

import { PINS, fileUrl, pinnedUrls, type PinnedFile } from "./pins.ts";

const CONTENT_KEY = /^(basemap|geo)\/([0-9a-f]{32})\.pmtiles$/;

describe("the pinned files (design note Q23: the hash is pinned in the repository)", () => {
  const entries: [string, PinnedFile][] = [
    ["basemap", PINS.basemap],
    ["geo", PINS.geo],
  ];

  test.each(entries)("%s is named by its content: the first 32 hex digits of its SHA-256", (folder, pin) => {
    const match = CONTENT_KEY.exec(pin.key);
    expect(match, pin.key).not.toBeNull();
    expect(match?.[1]).toBe(folder);
    expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(match?.[2]).toBe(pin.sha256.slice(0, 32));
  });

  test.each(entries)("%s holds zoom 0 to 6 and has a size", (_folder, pin) => {
    expect(pin.minzoom).toBe(0);
    expect(pin.maxzoom).toBe(6);
    expect(Number.isSafeInteger(pin.bytes) && pin.bytes > 0).toBe(true);
  });

  test("each pin records what it was built from", () => {
    expect(PINS.basemap.source.protomaps).toMatch(/^\d{8}\.pmtiles$/);
    expect(PINS.geo.source.naturalEarth).toMatch(/^v\d+\.\d+\.\d+$/);
  });
});

describe("fileUrl", () => {
  test("puts a key under the data-plane base the page chose from its hostname (Q22)", () => {
    expect(fileUrl("https://pub-0123abcd.r2.dev/", "basemap/0123.pmtiles")).toBe(
      "https://pub-0123abcd.r2.dev/basemap/0123.pmtiles",
    );
    expect(fileUrl("https://pub-0123abcd.r2.dev/preview/", "geo/4567.pmtiles")).toBe(
      "https://pub-0123abcd.r2.dev/preview/geo/4567.pmtiles",
    );
    expect(fileUrl("http://localhost:4321/data/", "geo/4567.pmtiles")).toBe(
      "http://localhost:4321/data/geo/4567.pmtiles",
    );
  });

  test("refuses a base without its trailing slash, which would drop the base's last segment", () => {
    expect(() => fileUrl("https://pub-0123abcd.r2.dev/preview", "geo/4567.pmtiles")).toThrow(/slash/);
  });

  test("refuses a key that could leave the base", () => {
    for (const key of ["../geo/4567.pmtiles", "/geo/4567.pmtiles", "geo/..", "geo/.", "https://elsewhere.example/x.pmtiles"]) {
      expect(() => fileUrl("https://pub-0123abcd.r2.dev/", key), key).toThrow(/key/);
    }
  });

  test("pinnedUrls gives the two pinned files under one base", () => {
    const base = "https://pub-0123abcd.r2.dev/";
    expect(pinnedUrls(base)).toEqual({
      basemapUrl: base + PINS.basemap.key,
      geoUrl: base + PINS.geo.key,
    });
  });
});
