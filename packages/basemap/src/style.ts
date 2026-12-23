// The Deep Field basemap style (P1 task 18; design note §3.2 and §9, task 18; plan §4, "Basemap").
//
// Two sets of layers, because the two sources have different schemas:
//   - Protomaps: our own PMTiles file, the world to zoom 6, drawn below zoom 7;
//   - OpenMapTiles: OpenFreeMap's public tiles (zoom 7 to 14), drawn from zoom 7.
// Both draw place names in local fonts. Detail uses the existing vector files and tile service.
//
// The fallbacks are modes, and fallback.ts switches between them while the map runs:
//   full              Protomaps below zoom 7, OpenMapTiles from zoom 7
//   own-only          OpenFreeMap unreachable: the zoom-6 layers overzoom to every zoom
//   openfreemap-only  our file unreadable: OpenFreeMap serves every zoom
//   none              both unreachable: the ocean background alone
//
// OpenFreeMap is not in the style itself. MapLibre fetches a source's tile index as soon as the
// source is added, so fallback.ts adds it on the way past zoom 6 and a visit that stays out
// contacts no one but our own data plane (design note §15: "OpenFreeMap sees tile requests past
// zoom 6").
//
// Every credit is ours. MapLibre renders a source's attribution as HTML, and the value in the
// style wins over the one in the source's tile index, so no text from a tile index or from the
// PMTiles file's metadata reaches the page.

export const COLORS = {
  ocean: "#030910",
  land: "#11181F",
  coast: "#2C3742",
  border: "#232E39",
  forest: "#172a2b",
  road: "#524f49",
  river: "#263c4b",
  building: "#353c41",
  label: "#dde1df",
  halo: "#141a20",
} as const;

/** OpenMapTiles layers draw from this zoom; Protomaps layers below it. */
export const SEAM_ZOOM = 7;
/** MapLibre's largest zoom, and so a layer's maxzoom when it has no upper limit. */
export const MAX_ZOOM = 24;

export const SOURCE_IDS = {
  protomaps: "protomaps",
  openmaptiles: "openmaptiles",
  geo: "geo",
} as const;

export const OPENFREEMAP_HOST = "tiles.openfreemap.org";
/** OpenFreeMap's documented tile index. The tile URLs it lists carry a dated version path. */
export const OPENFREEMAP_TILEJSON = `https://${OPENFREEMAP_HOST}/planet`;

const osm = (text: string): string => `<a href="https://www.openstreetmap.org/copyright">${text}</a>`;
export const ATTRIBUTION = {
  // OpenStreetMap's credit is required (ODbL); Protomaps asks for none.
  protomaps: `<a href="https://protomaps.com/">Protomaps</a> ${osm("© OpenStreetMap contributors")}`,
  // OpenFreeMap's homepage gives this credit; its own part is optional, and OpenMapTiles' design
  // licence (CC BY 4.0) asks for "© OpenMapTiles" linked to openmaptiles.org.
  openmaptiles: `<a href="https://openfreemap.org/">OpenFreeMap</a> <a href="https://openmaptiles.org/">© OpenMapTiles</a> Data from ${osm("OpenStreetMap")}`,
  // Natural Earth is in the public domain and asks for no credit; this one is a courtesy.
  geo: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
} as const;

export type BasemapMode = "full" | "own-only" | "openfreemap-only" | "none";
export type BasemapSet = "protomaps" | "openmaptiles";

/** The key, in each layer's metadata, that says which set the layer belongs to. */
export const BASEMAP_SET_KEY = "globalens:basemap";
/** The ocean background, the one basemap layer that belongs to neither set. */
export const BACKGROUND_ID = "deep-field/background";

/** The part of MapLibre's layer specification this style uses. */
export interface Layer {
  id: string;
  type: "background" | "fill" | "line" | "symbol";
  source?: string;
  "source-layer"?: string;
  minzoom: number;
  maxzoom: number;
  filter?: unknown[];
  layout: { visibility: "visible" | "none"; [property: string]: unknown };
  paint: Record<string, unknown>;
  metadata: { [BASEMAP_SET_KEY]: BasemapSet | "base" };
}

export interface VectorSource {
  type: "vector";
  url: string;
  attribution: string;
  promoteId?: Record<string, string>;
}

/** The part of MapLibre's style specification this style uses. */
export interface Style {
  version: 8;
  name: string;
  sources: Record<string, VectorSource>;
  layers: Layer[];
}

export interface LayerRange {
  visible: boolean;
  minzoom: number;
  maxzoom: number;
}

/** Where a set's layers draw in a mode. A hidden set keeps its full-mode range. */
export function layerRange(set: BasemapSet, mode: BasemapMode): LayerRange {
  const full: LayerRange =
    set === "protomaps"
      ? { visible: true, minzoom: 0, maxzoom: SEAM_ZOOM }
      : { visible: true, minzoom: SEAM_ZOOM, maxzoom: MAX_ZOOM };
  const everywhere: LayerRange = { visible: true, minzoom: 0, maxzoom: MAX_ZOOM };
  switch (mode) {
    case "full":
      return full;
    case "own-only":
      return set === "protomaps" ? everywhere : { ...full, visible: false };
    case "openfreemap-only":
      return set === "openmaptiles" ? everywhere : { ...full, visible: false };
    case "none":
      return { ...full, visible: false };
  }
}

const POLYGONS = ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]];
const COAST = { "line-color": COLORS.coast, "line-width": 1 };
const BORDER = { "line-color": COLORS.border, "line-width": 0.8 };
const DASHED_BORDER = { ...BORDER, "line-dasharray": [3, 2] };

type Draft = Omit<Layer, "minzoom" | "maxzoom" | "layout" | "metadata"> & {layout?: Record<string, unknown>; minzoom?: number};

function inSet(set: BasemapSet, mode: BasemapMode, drafts: Draft[]): Layer[] {
  const range = layerRange(set, mode);
  return drafts.map((draft) => ({
    ...draft,
    minzoom: Math.max(draft.minzoom ?? 0, range.minzoom),
    maxzoom: range.maxzoom,
    layout: { ...draft.layout, visibility: range.visible ? "visible" : "none" },
    metadata: { [BASEMAP_SET_KEY]: set },
  }));
}

/** The pinned Protomaps archive and OpenMapTiles both carry native and English names.
 * Their rank fields differ. MapLibre collides labels within each tile and across sources. */
function placeLabels(set: BasemapSet): Draft {
  const pm = set === "protomaps";
  const name = ["get", "name"];
  const english = ["coalesce", ["get", "name:en"], ["get", "name_en"], name];
  // Perú and Peru, or Hannover and Hanover, are one name to a reader. Accents and capitals do not
  // count, nor does one letter in the middle of a word that begins and ends the same.
  const local = ["to-string", name], known = ["to-string", english];
  const alike = ["any",
    ["==", local, known, ["collator", { "case-sensitive": false, "diacritic-sensitive": false }]],
    ["all", [">=", ["length", known], 6],
      ["<=", ["abs", ["-", ["length", local], ["length", known]]], 1],
      ["==", ["slice", local, 0, 3], ["slice", known, 0, 3]],
      ["==", ["slice", local, -3], ["slice", known, -3]]]];
  return {
    id: "deep-field/" + (pm ? "pm" : "omt") + "/places", type: "symbol",
    source: set, "source-layer": pm ? "places" : "place",
    filter: ["all", ["has", "name"], ["==", ["geometry-type"], "Point"],
      // Protomaps includes the next zoom's labels for interpolation. Defer shaping and
      // colliding them until their cartographic zoom (retain country names at world scale).
      ...(pm ? [["<=", ["coalesce", ["get", "min_zoom"], 0], ["max", 2, ["zoom"]]],
        // Below zoom 3 the page writes the countries itself (country-labels.ts), each of them once.
        ["any", ["!=", ["get", "kind"], "country"], [">=", ["zoom"], 3]]] : [])],
    layout: {
      "text-field": ["case", alike, english, ["concat", name, "\n", english]],
      "text-font": ["Arial", "Helvetica Neue", "sans-serif"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 1, 11, 5, 13, 11, 15],
      "text-max-width": 12, "text-padding": 5, "text-line-height": 1.12,
      "symbol-sort-key": ["coalesce", ["get", pm ? "min_zoom" : "rank"], 10],
    },
    paint: {"text-color": COLORS.label, "text-halo-color": COLORS.halo, "text-halo-width": 2.4},
  };
}

function landscape(set: BasemapSet): Draft {
  const pm = set === "protomaps";
  return {id: "deep-field/" + (pm ? "pm" : "omt") + "/landcover", type: "fill", minzoom:4,
    source: set, "source-layer": "landcover",
    filter: ["in", ["get", pm ? "kind" : "class"], ["literal", ["forest", "wood", "grass", "park"]]],
    paint: {"fill-color": COLORS.forest, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0, 6, 0.82]}};
}

function roads(set: BasemapSet): Draft {
  const pm = set === "protomaps";
  return {id: "deep-field/" + (pm ? "pm" : "omt") + "/roads", type: "line", minzoom:4,
    source: set, "source-layer": pm ? "roads" : "transportation",
    filter: ["in", ["get", pm ? "kind" : "class"],
      ["literal", ["highway", "major_road", "medium_road", "minor_road", "motorway", "trunk", "primary", "secondary", "tertiary", "minor", "street", "service"]]],
    paint: {"line-color": COLORS.road,
      "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.35, 8, 0.85, 13, 1.8, 16, 3],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0, 6, 0.65, 12, 0.9]}};
}

/** The Protomaps layers (basemap schema 4): earth, water, boundaries. */
export function protomapsLayers(mode: BasemapMode): Layer[] {
  const source = SOURCE_IDS.protomaps;
  return inSet("protomaps", mode, [
    {
      id: "deep-field/pm/earth",
      type: "fill",
      source,
      "source-layer": "earth",
      filter: POLYGONS,
      paint: { "fill-color": COLORS.land },
    },
    landscape("protomaps"),
    {
      // Oceans, lakes, rivers and reservoirs; not reefs, which are kept apart in the same layer.
      id: "deep-field/pm/water",
      type: "fill",
      source,
      "source-layer": "water",
      filter: ["all", POLYGONS, ["in", ["get", "kind"], ["literal", ["ocean", "lake", "water"]]]],
      paint: { "fill-color": COLORS.ocean },
    },
    {
      // The coast of seas and lakes. River banks are not outlined.
      id: "deep-field/pm/coast",
      type: "line",
      source,
      "source-layer": "water",
      filter: [
        "all",
        POLYGONS,
        [
          "any",
          ["in", ["get", "kind"], ["literal", ["ocean", "lake"]]],
          ["all", ["==", ["get", "kind"], "water"], ["==", ["get", "kind_detail"], "lake"]],
        ],
      ],
      paint: COAST,
    },
    roads("protomaps"),
    {
      id: "deep-field/pm/border",
      type: "line",
      source,
      "source-layer": "boundaries",
      filter: ["all", ["==", ["get", "kind"], "country"], ["!=", ["get", "disputed"], true]],
      paint: BORDER,
    },
    {
      // Disputed borders, and the borders of countries most others do not recognise.
      id: "deep-field/pm/border-disputed",
      type: "line",
      source,
      "source-layer": "boundaries",
      filter: [
        "any",
        ["all", ["==", ["get", "kind"], "country"], ["==", ["get", "disputed"], true]],
        ["==", ["get", "kind"], "unrecognized_country"],
      ],
      paint: DASHED_BORDER,
    },
    placeLabels("protomaps"),
  ]);
}

/** The OpenMapTiles layers (schema 3): a land background, water, boundary. */
export function openMapTilesLayers(mode: BasemapMode): Layer[] {
  const source = SOURCE_IDS.openmaptiles;
  return inSet("openmaptiles", mode, [
    {
      // OpenMapTiles has no land polygons: land is what the water does not cover.
      id: "deep-field/omt/land",
      type: "background",
      paint: { "background-color": COLORS.land },
    },
    landscape("openmaptiles"),
    {
      id: "deep-field/omt/water",
      type: "fill",
      source,
      "source-layer": "water",
      filter: POLYGONS,
      paint: { "fill-color": COLORS.ocean },
    },
    {
      id: "deep-field/omt/coast",
      type: "line",
      source,
      "source-layer": "water",
      filter: ["all", POLYGONS, ["in", ["get", "class"], ["literal", ["ocean", "lake"]]]],
      paint: COAST,
    },
    {id: "deep-field/omt/waterway", type: "line", source, "source-layer": "waterway",
      paint: {"line-color": COLORS.river, "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.7, 15, 2.2]}},
    {id: "deep-field/omt/buildings", type: "fill", minzoom:12, source, "source-layer": "building", paint: {"fill-color": COLORS.building}},
    roads("openmaptiles"),
    {
      // Country borders on land; sea borders are not drawn.
      id: "deep-field/omt/border",
      type: "line",
      source,
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["!=", ["get", "disputed"], 1]],
      paint: BORDER,
    },
    {
      id: "deep-field/omt/border-disputed",
      type: "line",
      source,
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["==", ["get", "disputed"], 1]],
      paint: DASHED_BORDER,
    },
    placeLabels("openmaptiles"),
  ]);
}

/** OpenFreeMap's source, which fallback.ts adds to the map when it is needed. */
export function openFreeMapSource(): VectorSource {
  return { type: "vector", url: OPENFREEMAP_TILEJSON, attribution: ATTRIBUTION.openmaptiles };
}

export interface StyleUrls {
  /** Our zoom-6 basemap file: pinnedUrls(dataPlaneBase).basemapUrl. */
  basemapUrl: string;
  /** The Natural Earth admin polygons, keyed by GDELT's codes (Q16): pinnedUrls(…).geoUrl. */
  geoUrl: string;
}

/**
 * The style a map starts from. The geo source has no layers here: task 13 adds the washes,
 * joined to its polygons by `code` through feature-state.
 */
export function deepFieldStyle(urls: StyleUrls, mode: BasemapMode = "full"): Style {
  return {
    version: 8,
    name: "GlobaLens Deep Field",
    sources: {
      [SOURCE_IDS.protomaps]: {
        type: "vector",
        url: `pmtiles://${urls.basemapUrl}`,
        attribution: ATTRIBUTION.protomaps,
      },
      [SOURCE_IDS.geo]: {
        type: "vector",
        url: `pmtiles://${urls.geoUrl}`,
        attribution: ATTRIBUTION.geo,
        promoteId: { countries: "code", adm1: "code" },
      },
    },
    layers: [
      {
        id: BACKGROUND_ID,
        type: "background",
        minzoom: 0,
        maxzoom: MAX_ZOOM,
        layout: { visibility: "visible" },
        paint: { "background-color": COLORS.ocean },
        metadata: { [BASEMAP_SET_KEY]: "base" },
      },
      ...protomapsLayers(mode),
    ],
  };
}
