import { describe, expect, test } from "vitest";

import { contentKey, describeFile, readHeader } from "./manifest.ts";

/** A PMTiles v3 header (127 bytes, little-endian), with the fields the build reads. */
function header(fields: { minZoom: number; maxZoom: number; tileType?: number; magic?: string; version?: number }): Uint8Array {
  const bytes = new Uint8Array(127);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode(fields.magic ?? "PMTiles"), 0);
  view.setUint8(7, fields.version ?? 3);
  view.setBigUint64(72, 5461n, true); // addressed tiles
  view.setBigUint64(80, 3399n, true); // tile entries
  view.setBigUint64(88, 2894n, true); // tile contents
  view.setUint8(98, 2); // tile compression: gzip
  view.setUint8(99, fields.tileType ?? 1); // MVT
  view.setUint8(100, fields.minZoom);
  view.setUint8(101, fields.maxZoom);
  return bytes;
}

describe("contentKey: an object is named by its content, as task 11's data plane names its own", () => {
  test("the folder, the first 32 hex digits of the SHA-256, and the extension", () => {
    // SHA-256("hello") = 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
    const bytes = new TextEncoder().encode("hello");
    expect(contentKey("basemap", bytes)).toBe("basemap/2cf24dba5fb0a30e26e83b2ac5b9e29e.pmtiles");
    expect(contentKey("geo", bytes)).toBe("geo/2cf24dba5fb0a30e26e83b2ac5b9e29e.pmtiles");
  });
});

describe("readHeader", () => {
  test("reads the zoom range, the tile type and the tile counts", () => {
    expect(readHeader(header({ minZoom: 0, maxZoom: 6 }))).toEqual({
      minZoom: 0,
      maxZoom: 6,
      tileType: "mvt",
      tileCompression: "gzip",
      addressedTiles: 5461,
      tileEntries: 3399,
      tileContents: 2894,
    });
  });

  test("refuses what is not a PMTiles v3 archive of vector tiles", () => {
    expect(() => readHeader(header({ minZoom: 0, maxZoom: 6, magic: "MBTiles" }))).toThrow(/not a PMTiles/);
    expect(() => readHeader(header({ minZoom: 0, maxZoom: 6, version: 2 }))).toThrow(/version 3/);
    expect(() => readHeader(header({ minZoom: 0, maxZoom: 6, tileType: 2 }))).toThrow(/vector tiles/);
    expect(() => readHeader(new Uint8Array(20))).toThrow(/too short/);
  });
});

describe("describeFile", () => {
  test("gives the manifest entry: key, digest, size, zoom range and what it was built from", () => {
    const bytes = new Uint8Array([...header({ minZoom: 0, maxZoom: 6 }), 1, 2, 3]);
    const entry = describeFile("basemap", bytes, { protomaps: "20261128.pmtiles", schema: "4.15.2" });
    expect(entry.key).toMatch(/^basemap\/[0-9a-f]{32}\.pmtiles$/);
    expect(entry.key.slice("basemap/".length, -".pmtiles".length)).toBe(entry.sha256.slice(0, 32));
    expect(entry).toMatchObject({ bytes: 130, minzoom: 0, maxzoom: 6, source: { protomaps: "20261128.pmtiles", schema: "4.15.2" } });
  });

  test("refuses a file that does not cover zoom 0 to 6", () => {
    expect(() => describeFile("geo", header({ minZoom: 0, maxZoom: 7 }), { naturalEarth: "v5.1.2" })).toThrow(/zoom 0 to 6/);
    expect(() => describeFile("geo", header({ minZoom: 1, maxZoom: 6 }), { naturalEarth: "v5.1.2" })).toThrow(/zoom 0 to 6/);
  });
});
