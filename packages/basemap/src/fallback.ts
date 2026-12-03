// The basemap's fallbacks at run time (P1 task 18; plan §4, "Basemap"; risk R27).
//
// watchBasemap(map) starts in the full mode and watches the map's events:
//
// - OpenFreeMap joins the map once the camera reaches zoom 6.5, half a zoom before its layers
//   draw, so its tile index is loaded by the time they are needed. Until then the visit contacts
//   no one but our own data plane.
// - If OpenFreeMap cannot be reached (its tile index fails, or FAILURE_THRESHOLD of its tiles
//   fail in a row), the mode becomes own-only: the zoom-6 layers draw at every zoom, larger
//   but with no finer detail.
// - If our own file cannot be read (its header fails, or FAILURE_THRESHOLD of its tiles fail in
//   a row: the r2.dev address is rate-limited), the mode becomes openfreemap-only and OpenFreeMap
//   is added at once, whatever the zoom.
// - If both fail, only the ocean background is left.
// - A loaded tile starts its source's count again. A failed source is not tried again within the
//   visit, so the map never flickers between two sources.
//
// The controller changes only the basemap's own layers, so the layers task 13 adds above them
// stay as they are. It keeps no state in the style: if the page ever replaces the style
// (map.setStyle), it has to start a new watch.
import {
  BACKGROUND_ID,
  SOURCE_IDS,
  openFreeMapSource,
  openMapTilesLayers,
  protomapsLayers,
  type BasemapMode,
  type BasemapSet,
  type Layer,
} from "./style.ts";

export const OPENFREEMAP_ZOOM = 6.5;
export const FAILURE_THRESHOLD = 3;

type Listener = (event: unknown) => void;
type EventName = "zoom" | "error" | "data";

/** The part of a MapLibre map the controller uses. MapLibre's Map has all of it. */
export interface MapLike {
  getZoom(): number;
  on(type: EventName, listener: Listener): unknown;
  off(type: EventName, listener: Listener): unknown;
  getSource(id: string): unknown;
  addSource(id: string, source: object): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: object, beforeId?: string): unknown;
  getStyle(): { layers?: readonly { id: string }[] } | undefined;
  setLayerZoomRange(id: string, minzoom: number, maxzoom: number): unknown;
  setLayoutProperty(id: string, name: "visibility", value: "visible" | "none"): unknown;
}

export interface BasemapWatch {
  /** The mode the map is in now. */
  readonly mode: BasemapMode;
  /** The renderer settled with a group of missing provider tiles. */
  detailTilesMissing(): void;
  /** Remove every listener. The layers stay as they are. */
  stop(): void;
}

export interface WatchOptions {
  /** Called once for each change of mode, for example to tell the visitor the map is coarser. */
  onModeChange?: (mode: BasemapMode) => void;
}

const BASEMAP_IDS = new Set([
  BACKGROUND_ID,
  ...[...protomapsLayers("full"), ...openMapTilesLayers("full")].map((layer) => layer.id),
]);

function field(event: unknown, name: string): unknown {
  return typeof event === "object" && event !== null ? (event as Record<string, unknown>)[name] : undefined;
}

/** The basemap set whose source an event is about, if it is about one of ours. */
function setOf(event: unknown): BasemapSet | undefined {
  const sourceId = field(event, "sourceId");
  if (sourceId === SOURCE_IDS.protomaps) return "protomaps";
  if (sourceId === SOURCE_IDS.openmaptiles) return "openmaptiles";
  return undefined;
}

/** The first layer above the basemap, which OpenMapTiles' layers go below, if there is one. */
function layerAboveBasemap(map: MapLike): string | undefined {
  const ids = (map.getStyle()?.layers ?? []).map((layer) => layer.id);
  let last = -1;
  ids.forEach((id, index) => {
    if (BASEMAP_IDS.has(id)) last = index;
  });
  return ids[last + 1];
}

function place(map: MapLike, layer: Layer): void {
  if (map.getLayer(layer.id) === undefined) return;
  map.setLayerZoomRange(layer.id, layer.minzoom, layer.maxzoom);
  map.setLayoutProperty(layer.id, "visibility", layer.layout.visibility);
}

export function watchBasemap(map: MapLike, options: WatchOptions = {}): BasemapWatch {
  let mode: BasemapMode = "full";
  const failed: Record<BasemapSet, boolean> = { protomaps: false, openmaptiles: false };
  const strikes: Record<BasemapSet, number> = { protomaps: 0, openmaptiles: 0 };

  const needsOpenFreeMap = (): boolean =>
    !failed.openmaptiles && (mode === "openfreemap-only" || (mode === "full" && map.getZoom() >= OPENFREEMAP_ZOOM));

  function addOpenFreeMap(): void {
    if (map.getSource(SOURCE_IDS.openmaptiles) !== undefined) return;
    map.addSource(SOURCE_IDS.openmaptiles, openFreeMapSource());
    const before = layerAboveBasemap(map);
    for (const layer of openMapTilesLayers(mode)) map.addLayer(layer, before);
  }

  function fail(set: BasemapSet): void {
    failed[set] = true;
    mode = failed.protomaps && failed.openmaptiles ? "none" : failed.protomaps ? "openfreemap-only" : "own-only";
    for (const layer of [...protomapsLayers(mode), ...openMapTilesLayers(mode)]) place(map, layer);
    if (needsOpenFreeMap()) addOpenFreeMap();
    options.onModeChange?.(mode);
  }

  const onError: Listener = (event) => {
    const set = setOf(event);
    if (set === undefined || failed[set]) return;
    // An error with no tile is the source itself: OpenFreeMap's tile index, or our file's header.
    if (field(event, "tile") === undefined) return fail(set);
    strikes[set] += 1;
    if (strikes[set] >= FAILURE_THRESHOLD) fail(set);
  };
  const onData: Listener = (event) => {
    const set = setOf(event);
    if (set !== undefined && field(event, "dataType") === "source" && field(event, "tile") !== undefined) {
      strikes[set] = 0;
    }
  };
  const onZoom: Listener = () => {
    if (needsOpenFreeMap()) addOpenFreeMap();
  };

  map.on("error", onError);
  map.on("data", onData);
  map.on("zoom", onZoom);
  if (needsOpenFreeMap()) addOpenFreeMap();

  return {
    get mode() {
      return mode;
    },
    detailTilesMissing() {
      if (!failed.openmaptiles) fail("openmaptiles");
    },
    stop() {
      map.off("error", onError);
      map.off("data", onData);
      map.off("zoom", onZoom);
    },
  };
}
