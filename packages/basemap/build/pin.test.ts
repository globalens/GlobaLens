import { describe, expect, test } from "vitest";

import type { Manifest } from "./manifest.ts";
import { applyManifest, serialize } from "./pin.ts";

const BASEMAP_SHA = "84cba626ccb36fa35cff3bbb3cde5726bd62152216e3b538d0495ef714b23ecb";
const GEO_SHA = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";

function manifest(basemapSha = BASEMAP_SHA, build = "20261128.pmtiles"): Manifest {
  return {
    v: 1,
    basemap: {
      key: `basemap/${basemapSha.slice(0, 32)}.pmtiles`,
      sha256: basemapSha,
      bytes: 45142257,
      minzoom: 0,
      maxzoom: 6,
      source: { protomaps: build, schema: "4.15.2" },
      tiles: { addressed: 5461, entries: 3399, contents: 2894 },
    },
    geo: {
      key: `geo/${GEO_SHA.slice(0, 32)}.pmtiles`,
      sha256: GEO_SHA,
      bytes: 9000000,
      minzoom: 0,
      maxzoom: 6,
      source: { naturalEarth: "v5.1.2" },
      tiles: { addressed: 5461, entries: 2000, contents: 1900 },
    },
  };
}

const COMMENT = "kept as it is";
const current = { $comment: COMMENT, ...applyManifest({ $comment: COMMENT }, manifest()).pins };

describe("applyManifest: what the bot pull request writes to pins.json", () => {
  test("takes each file's key, digest, size, zoom range and source from the manifest", () => {
    expect(current.basemap).toEqual({
      key: `basemap/${BASEMAP_SHA.slice(0, 32)}.pmtiles`,
      sha256: BASEMAP_SHA,
      bytes: 45142257,
      minzoom: 0,
      maxzoom: 6,
      source: { protomaps: "20261128.pmtiles", schema: "4.15.2" },
    });
    expect(current.$comment).toBe(COMMENT);
  });

  test("says nothing changed when the build gave the same files, so no pull request is opened", () => {
    expect(applyManifest(current, manifest()).changed).toBe(false);
  });

  test("says what changed when a new Protomaps build gave a new file", () => {
    const newer = "1111111111111111111111111111111111111111111111111111111111111111";
    const { pins, changed } = applyManifest(current, manifest(newer, "20261205.pmtiles"));
    expect(changed).toBe(true);
    expect(pins.basemap.key).toBe("basemap/11111111111111111111111111111111.pmtiles");
    expect(pins.basemap.source.protomaps).toBe("20261205.pmtiles");
    expect(pins.geo).toEqual(current.geo);
  });

  test("refuses a manifest whose key does not name its own digest", () => {
    const bad = manifest();
    bad.geo.key = `geo/${"2".repeat(32)}.pmtiles`;
    expect(() => applyManifest(current, bad)).toThrow(/geo: the key does not match the SHA-256/);
  });

  test("refuses a file that does not cover zoom 0 to 6", () => {
    const bad = manifest();
    bad.basemap.maxzoom = 7;
    expect(() => applyManifest(current, bad)).toThrow(/basemap: zoom 0 to 6/);
  });
});

describe("serialize", () => {
  test("writes pins.json the same way every time: two-space JSON, fixed key order, one newline at the end", () => {
    const text = serialize(current);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toBe(serialize(JSON.parse(text) as typeof current));
    expect(Object.keys(JSON.parse(text) as object)).toEqual(["$comment", "basemap", "geo"]);
    expect(text).toContain('\n  "basemap": {\n    "key": ');
  });
});
