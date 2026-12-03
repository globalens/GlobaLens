import { describe, expect, test } from "vitest";

import {
  ATTRIBUTION,
  BASEMAP_SET_KEY,
  COLORS,
  MAX_ZOOM,
  OPENFREEMAP_HOST,
  OPENFREEMAP_TILEJSON,
  SEAM_ZOOM,
  SOURCE_IDS,
  deepFieldStyle,
  layerRange,
  openFreeMapSource,
  openMapTilesLayers,
  protomapsLayers,
  type BasemapMode,
  type BasemapSet,
  type Layer,
} from "./style.ts";
import { passes, type ExampleFeature } from "./testkit.ts";

const URLS = {
  basemapUrl: "https://pub-0123abcd.r2.dev/basemap/0123456789abcdef0123456789abcdef.pmtiles",
  geoUrl: "https://pub-0123abcd.r2.dev/geo/fedcba9876543210fedcba9876543210.pmtiles",
};
const MODES: BasemapMode[] = ["full", "own-only", "openfreemap-only", "none"];
const style = deepFieldStyle(URLS);
const allLayers = (mode: BasemapMode): Layer[] => [...deepFieldStyle(URLS, mode).layers, ...openMapTilesLayers(mode)];
const layer = (layers: Layer[], id: string): Layer => {
  const found = layers.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no layer ${id}`);
  return found;
};

/** Whether a layer draws at a zoom: visible, and minzoom <= zoom < maxzoom (MapLibre's rule). */
function drawsAt(item: Layer, zoom: number): boolean {
  if (item.layout?.visibility === "none") return false;
  return (item.minzoom ?? 0) <= zoom && zoom < (item.maxzoom ?? MAX_ZOOM);
}

function setsDrawingAt(layers: Layer[], zoom: number): Set<BasemapSet> {
  const sets = new Set<BasemapSet>();
  for (const item of layers) {
    const set = item.metadata[BASEMAP_SET_KEY];
    if (set !== "base" && drawsAt(item, zoom)) sets.add(set);
  }
  return sets;
}

describe("the Deep Field style", () => {
  test("is a MapLibre style (version 8) whose sources are our two files, read through the PMTiles protocol", () => {
    expect(style.version).toBe(8);
    expect(style.sources[SOURCE_IDS.protomaps]).toEqual({
      type: "vector",
      url: `pmtiles://${URLS.basemapUrl}`,
      attribution: ATTRIBUTION.protomaps,
    });
    expect(style.sources[SOURCE_IDS.geo]).toEqual({
      type: "vector",
      url: `pmtiles://${URLS.geoUrl}`,
      attribution: ATTRIBUTION.geo,
      promoteId: { countries: "code", adm1: "code" },
    });
  });

  test("does not name OpenFreeMap: it is added on the way past zoom 6, so a visit that stays out contacts no one else", () => {
    expect(Object.keys(style.sources).sort()).toEqual([SOURCE_IDS.geo, SOURCE_IDS.protomaps].sort());
    expect(JSON.stringify(style)).not.toContain(OPENFREEMAP_HOST);
  });

  test("labels both tile schemas with local fonts and keeps the first view independent of glyph servers", () => {
    for (const mode of MODES) {
      const labels = allLayers(mode).filter(item => item.type === "symbol");
      expect(labels.map(item => item["source-layer"])).toEqual(["places", "place"]);
      expect(labels.every(item => JSON.stringify(item.layout).includes("name:en"))).toBe(true);
    }
    expect(style).not.toHaveProperty("glyphs");
    expect(style).not.toHaveProperty("sprite");
  });

  test("uses named cartographic colours", () => {
    const used = new Set<string>();
    for (const item of allLayers("full")) {
      for (const [property, value] of Object.entries(item.paint)) {
        if (property.endsWith("-color")) used.add(String(value));
      }
    }
    expect([...used].sort()).toEqual(Object.values(COLORS).sort());
    expect(layer(style.layers, "deep-field/background").paint["background-color"]).toBe(COLORS.ocean);
  });

  test("gives every layer a unique id and a source that exists", () => {
    const layers = allLayers("full");
    expect(new Set(layers.map((item) => item.id)).size).toBe(layers.length);
    const sources = { ...style.sources, [SOURCE_IDS.openmaptiles]: openFreeMapSource() };
    for (const item of layers) {
      if (item.type === "background") expect(item.source).toBeUndefined();
      else expect(sources).toHaveProperty(item.source ?? "<none>");
    }
  });

  test("puts the ocean background first, then the Protomaps layers, then the OpenMapTiles layers", () => {
    const order = allLayers("full").map((item) => item.metadata[BASEMAP_SET_KEY]);
    expect(order[0]).toBe("base");
    const firstOpenMapTiles = order.indexOf("openmaptiles");
    expect(order.lastIndexOf("protomaps")).toBeLessThan(firstOpenMapTiles);
    expect(order.slice(1, firstOpenMapTiles).every((set) => set === "protomaps")).toBe(true);
  });
});

describe("two sets of layers, because the two sources have different schemas", () => {
  test("the Protomaps layers read only the Protomaps basemap's layers", () => {
    for (const item of protomapsLayers("full")) {
      expect(item.source).toBe(SOURCE_IDS.protomaps);
      expect(["earth", "landcover", "roads", "places", "water", "boundaries"]).toContain(item["source-layer"]);
    }
  });

  test("the OpenMapTiles layers read only OpenMapTiles layers, or draw the land beneath them", () => {
    for (const item of openMapTilesLayers("full")) {
      if (item.type === "background") {
        expect(item.paint["background-color"]).toBe(COLORS.land);
        continue;
      }
      expect(item.source).toBe(SOURCE_IDS.openmaptiles);
      expect(["water", "boundary", "landcover", "transportation", "waterway", "building", "place"]).toContain(item["source-layer"]);
    }
  });

  // Example features, each in its source layer, with the properties each schema really carries
  // (Protomaps 4.15 and OpenMapTiles 3.16, read from a zoom 0-6 extract and from OpenFreeMap's
  // tile index on 2026-11-29).
  type Example = [sourceLayer: string, feature: ExampleFeature];
  const pm: Record<string, Example> = {
    earth: ["earth", { geometry: "MultiPolygon", properties: { kind: "earth" } }],
    ocean: ["water", { geometry: "MultiPolygon", properties: { kind: "ocean" } }],
    lake: ["water", { geometry: "MultiPolygon", properties: { kind: "lake" } }],
    lakeAtZoom6: ["water", { geometry: "MultiPolygon", properties: { kind: "water", kind_detail: "lake" } }],
    river: ["water", { geometry: "MultiPolygon", properties: { kind: "water", kind_detail: "river" } }],
    reef: ["water", { geometry: "Polygon", properties: { kind: "reef" } }],
    seaLabel: ["water", { geometry: "Point", properties: { kind: "sea" } }],
    border: ["boundaries", { geometry: "LineString", properties: { kind: "country", kind_detail: 2 } }],
    disputed: ["boundaries", { geometry: "LineString", properties: { kind: "country", kind_detail: 2, disputed: true } }],
    unrecognized: ["boundaries", { geometry: "LineString", properties: { kind: "unrecognized_country", kind_detail: 3 } }],
    mapUnit: ["boundaries", { geometry: "LineString", properties: { kind: "map_unit", kind_detail: 3 } }],
    overlayLimit: ["boundaries", { geometry: "LineString", properties: { kind: "overlay_limit", kind_detail: 3 } }],
    region: ["boundaries", { geometry: "MultiLineString", properties: { kind: "region", kind_detail: 4 } }],
  };
  const omt: Record<string, Example> = {
    ocean: ["water", { geometry: "Polygon", properties: { class: "ocean" } }],
    lake: ["water", { geometry: "Polygon", properties: { class: "lake" } }],
    river: ["water", { geometry: "Polygon", properties: { class: "river" } }],
    border: ["boundary", { geometry: "LineString", properties: { admin_level: 2, maritime: 0, disputed: 0 } }],
    seaBorder: ["boundary", { geometry: "LineString", properties: { admin_level: 2, maritime: 1, disputed: 0 } }],
    disputed: ["boundary", { geometry: "LineString", properties: { admin_level: 2, maritime: 0, disputed: 1 } }],
    disputedAtSea: ["boundary", { geometry: "LineString", properties: { admin_level: 2, maritime: 1, disputed: 1 } }],
    region: ["boundary", { geometry: "LineString", properties: { admin_level: 4, maritime: 0, disputed: 0 } }],
  };

  function drawn(item: Layer, examples: Record<string, Example>): string[] {
    return Object.entries(examples)
      .filter(([, [sourceLayer, feature]]) => sourceLayer === item["source-layer"] && passes(item.filter, feature))
      .map(([name]) => name)
      .sort();
  }

  test.each([
    ["deep-field/pm/earth", ["earth"]],
    ["deep-field/pm/water", ["lake", "lakeAtZoom6", "ocean", "river"]],
    ["deep-field/pm/coast", ["lake", "lakeAtZoom6", "ocean"]],
    ["deep-field/pm/border", ["border"]],
    ["deep-field/pm/border-disputed", ["disputed", "unrecognized"]],
  ])("Protomaps: %s draws %j", (id, expected) => {
    expect(drawn(layer(protomapsLayers("full"), id), pm)).toEqual(expected);
  });

  test.each([
    ["deep-field/omt/water", ["lake", "ocean", "river"]],
    ["deep-field/omt/coast", ["lake", "ocean"]],
    ["deep-field/omt/border", ["border"]],
    ["deep-field/omt/border-disputed", ["disputed"]],
  ])("OpenMapTiles: %s draws %j", (id, expected) => {
    expect(drawn(layer(openMapTilesLayers("full"), id), omt)).toEqual(expected);
  });

  test("coasts are 1 px and borders 0.8 px, as frame 1 draws them; disputed borders are dashed", () => {
    for (const item of allLayers("full")) {
      if (item.id.endsWith("/coast")) {
        expect(item.paint).toMatchObject({ "line-color": COLORS.coast, "line-width": 1 });
      } else if (item.id.endsWith("/border")) {
        expect(item.paint).toMatchObject({ "line-color": COLORS.border, "line-width": 0.8 });
        expect(item.paint).not.toHaveProperty("line-dasharray");
      } else if (item.id.endsWith("/border-disputed")) {
        expect(item.paint).toMatchObject({ "line-color": COLORS.border, "line-width": 0.8 });
        expect(item.paint["line-dasharray"]).toEqual([3, 2]);
      }
    }
  });
});

describe("zoom ranges in each mode", () => {
  const zooms = Array.from({ length: 4 * 15 }, (_, step) => step / 4); // 0, 0.25, … 14.75

  test(`full: exactly one set draws at every zoom, Protomaps below ${SEAM_ZOOM} and OpenMapTiles from it`, () => {
    const layers = allLayers("full");
    for (const zoom of zooms) {
      expect([...setsDrawingAt(layers, zoom)], `zoom ${zoom}`).toEqual([zoom < SEAM_ZOOM ? "protomaps" : "openmaptiles"]);
    }
    expect(SEAM_ZOOM).toBe(7);
  });

  test("own-only (OpenFreeMap unreachable): the zoom-6 layers overzoom to every zoom the camera allows", () => {
    expect(layerRange("protomaps", "own-only")).toEqual({ visible: true, minzoom: 0, maxzoom: MAX_ZOOM });
    expect(layerRange("openmaptiles", "own-only").visible).toBe(false);
    const layers = allLayers("own-only");
    // The Lens's smallest aperture, 25 km, is about zoom 9 (design note §9, task 14).
    for (const zoom of [...zooms, 20, 23.9]) expect([...setsDrawingAt(layers, zoom)], `zoom ${zoom}`).toEqual(["protomaps"]);
    expect(MAX_ZOOM).toBe(24);
  });

  test("openfreemap-only (our file unreadable): OpenFreeMap serves every zoom", () => {
    expect(layerRange("openmaptiles", "openfreemap-only")).toEqual({ visible: true, minzoom: 0, maxzoom: MAX_ZOOM });
    expect(layerRange("protomaps", "openfreemap-only").visible).toBe(false);
    const layers = allLayers("openfreemap-only");
    for (const zoom of zooms) expect([...setsDrawingAt(layers, zoom)], `zoom ${zoom}`).toEqual(["openmaptiles"]);
  });

  test("none (both unreachable): only the ocean background draws", () => {
    const layers = allLayers("none");
    for (const zoom of zooms) expect(setsDrawingAt(layers, zoom).size).toBe(0);
    expect(drawsAt(layer(layers, "deep-field/background"), 3)).toBe(true);
  });

  test("the style itself is the full mode unless told otherwise", () => {
    expect(deepFieldStyle(URLS)).toEqual(deepFieldStyle(URLS, "full"));
  });
});

describe("credits", () => {
  test("OpenStreetMap is credited on both basemap sources, linked to its copyright page (ODbL)", () => {
    for (const credit of [ATTRIBUTION.protomaps, ATTRIBUTION.openmaptiles]) {
      expect(credit).toContain('<a href="https://www.openstreetmap.org/copyright">');
    }
    expect(ATTRIBUTION.protomaps).toContain("© OpenStreetMap contributors</a>");
    expect(ATTRIBUTION.openmaptiles).toContain("OpenStreetMap</a>");
  });

  test("OpenMapTiles is credited with a link to openmaptiles.org, as its design licence (CC BY 4.0) asks", () => {
    expect(ATTRIBUTION.openmaptiles).toContain('<a href="https://openmaptiles.org/">© OpenMapTiles</a>');
    expect(ATTRIBUTION.openmaptiles).toContain('<a href="https://openfreemap.org/">OpenFreeMap</a>');
  });

  test("Protomaps and Natural Earth are credited although neither requires it", () => {
    expect(ATTRIBUTION.protomaps).toContain('<a href="https://protomaps.com/">Protomaps</a>');
    expect(ATTRIBUTION.geo).toBe('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');
  });

  test("every credit is ours: no source takes its attribution from a tile index, which MapLibre renders as HTML", () => {
    const sources = { ...style.sources, [SOURCE_IDS.openmaptiles]: openFreeMapSource() };
    for (const source of Object.values(sources)) expect(source.attribution).toMatch(/^<a href="https:\/\//);
  });
});

describe("OpenFreeMap", () => {
  test("is read through its documented tile index on its one tile host", () => {
    expect(openFreeMapSource()).toEqual({
      type: "vector",
      url: OPENFREEMAP_TILEJSON,
      attribution: ATTRIBUTION.openmaptiles,
    });
    expect(new URL(OPENFREEMAP_TILEJSON).host).toBe(OPENFREEMAP_HOST);
    expect(OPENFREEMAP_HOST).toBe("tiles.openfreemap.org");
  });
});
