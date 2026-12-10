import { describe, expect, test } from "vitest";

import { FAILURE_THRESHOLD, OPENFREEMAP_ZOOM, watchBasemap, type MapLike } from "./fallback.ts";
import {
  BASEMAP_SET_KEY,
  MAX_ZOOM,
  SEAM_ZOOM,
  SOURCE_IDS,
  deepFieldStyle,
  openFreeMapSource,
  type BasemapMode,
  type Layer,
} from "./style.ts";

type Listener = (event: unknown) => void;

interface FakeLayer {
  id: string;
  set: string;
  minzoom: number;
  maxzoom: number;
  visibility: "visible" | "none";
}

const fake = (layer: Layer): FakeLayer => ({
  id: layer.id,
  set: layer.metadata[BASEMAP_SET_KEY],
  minzoom: layer.minzoom,
  maxzoom: layer.maxzoom,
  visibility: layer.layout.visibility,
});

/** The part of a MapLibre map the controller uses, kept in memory, with a camera the test moves. */
class FakeMap implements MapLike {
  readonly layers: FakeLayer[];
  readonly sources = new Map<string, unknown>();
  readonly listeners = new Map<string, Set<Listener>>();
  readonly added: string[] = [];

  zoom: number;

  constructor(zoom: number) {
    this.zoom = zoom;
    const style = deepFieldStyle({
      basemapUrl: "https://pub-0123abcd.r2.dev/basemap/0123456789abcdef0123456789abcdef.pmtiles",
      geoUrl: "https://pub-0123abcd.r2.dev/geo/fedcba9876543210fedcba9876543210.pmtiles",
    });
    for (const [id, source] of Object.entries(style.sources)) this.sources.set(id, source);
    this.layers = style.layers.map(fake);
    // Task 13's layers sit above the basemap: the washes, then the discs.
    this.layers.push(
      { id: "washes", set: "data", minzoom: 0, maxzoom: MAX_ZOOM, visibility: "visible" },
      { id: "discs", set: "data", minzoom: 0, maxzoom: MAX_ZOOM, visibility: "visible" },
    );
  }

  getZoom(): number {
    return this.zoom;
  }
  on(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  off(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  fire(type: string, event: object = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  getSource(id: string): unknown {
    return this.sources.get(id);
  }
  addSource(id: string, source: object): void {
    if (this.sources.has(id)) throw new Error(`source ${id} exists`);
    this.sources.set(id, source);
    this.added.push(`source ${id}`);
  }
  getLayer(id: string): unknown {
    return this.layers.find((layer) => layer.id === id);
  }
  addLayer(layer: object, beforeId?: string): void {
    const item = fake(layer as Layer);
    if (this.getLayer(item.id)) throw new Error(`layer ${item.id} exists`);
    const index = beforeId === undefined ? -1 : this.layers.findIndex((candidate) => candidate.id === beforeId);
    if (beforeId !== undefined && index < 0) throw new Error(`no layer ${beforeId} to add before`);
    this.layers.splice(index < 0 ? this.layers.length : index, 0, item);
    this.added.push(`layer ${item.id}`);
  }
  getStyle(): { layers: { id: string }[] } {
    return { layers: this.layers.map(({ id }) => ({ id })) };
  }
  setLayerZoomRange(id: string, minzoom: number, maxzoom: number): void {
    const layer = this.layers.find((candidate) => candidate.id === id);
    if (!layer) throw new Error(`no layer ${id}`);
    layer.minzoom = minzoom;
    layer.maxzoom = maxzoom;
  }
  setLayoutProperty(id: string, name: string, value: unknown): void {
    const layer = this.layers.find((candidate) => candidate.id === id);
    if (!layer) throw new Error(`no layer ${id}`);
    if (name !== "visibility" || (value !== "visible" && value !== "none")) throw new Error(`${name}=${String(value)}`);
    layer.visibility = value;
  }

  zoomTo(zoom: number): void {
    this.zoom = zoom;
    this.fire("zoom");
  }
  /** Which sets draw at a zoom, by MapLibre's rule: visible, and minzoom <= zoom < maxzoom. */
  drawing(zoom: number): string[] {
    const sets = this.layers
      .filter((layer) => layer.visibility === "visible" && layer.minzoom <= zoom && zoom < layer.maxzoom)
      .map((layer) => layer.set);
    return [...new Set(sets)].filter((set) => set !== "data").sort();
  }
  hasOpenFreeMap(): boolean {
    return this.sources.has(SOURCE_IDS.openmaptiles);
  }
}

const tileError = (sourceId: string) => ({ error: new Error("504"), sourceId, tile: { state: "errored" } });
const sourceError = (sourceId: string) => ({ error: new Error("failed to fetch"), sourceId });
const tileLoaded = (sourceId: string) => ({ dataType: "source", sourceId, tile: { state: "loaded" } });

describe("OpenFreeMap joins the map on the way past zoom 6", () => {
  test("not at all while the camera stays below it", () => {
    const map = new FakeMap(2);
    const watch = watchBasemap(map);
    for (const zoom of [3, 5, 6, OPENFREEMAP_ZOOM - 0.01]) map.zoomTo(zoom);
    expect(map.hasOpenFreeMap()).toBe(false);
    expect(watch.mode).toBe("full");
    expect(map.drawing(6.99)).toEqual(["base", "protomaps"]);
    expect(OPENFREEMAP_ZOOM).toBe(6.5);
  });

  test("once, when the camera reaches zoom 6.5, with its layers between the basemap and the data", () => {
    const map = new FakeMap(2);
    watchBasemap(map);
    map.zoomTo(OPENFREEMAP_ZOOM);
    map.zoomTo(8);
    map.zoomTo(12);
    expect(map.sources.get(SOURCE_IDS.openmaptiles)).toEqual(openFreeMapSource());
    expect(map.added.filter((entry) => entry.startsWith("source"))).toEqual([`source ${SOURCE_IDS.openmaptiles}`]);
    const ids = map.layers.map((layer) => layer.id);
    const firstData = ids.indexOf("washes");
    expect(ids.slice(firstData)).toEqual(["washes", "discs", "deep-field/omt/places"]);
    expect(map.layers.slice(0, firstData).map((layer) => layer.set).at(-1)).toBe("openmaptiles");
    expect(map.drawing(SEAM_ZOOM - 0.01)).toEqual(["base", "protomaps"]);
    expect(map.drawing(SEAM_ZOOM)).toEqual(["base", "openmaptiles"]);
  });

  test("straight away when the map opens past zoom 6.5, as a shared link can", () => {
    const map = new FakeMap(9);
    watchBasemap(map);
    expect(map.hasOpenFreeMap()).toBe(true);
    expect(map.drawing(9)).toEqual(["base", "openmaptiles"]);
  });
});

describe("if OpenFreeMap cannot be reached, the zoom-6 layers overzoom", () => {
  test("when its tile index fails to load", () => {
    const map = new FakeMap(8);
    const watch = watchBasemap(map);
    map.fire("error", sourceError(SOURCE_IDS.openmaptiles));
    expect(watch.mode).toBe("own-only");
    // Down to the Lens's smallest aperture (about zoom 9) and beyond.
    for (const zoom of [0, 6, SEAM_ZOOM, 9, 14, MAX_ZOOM - 0.01]) expect(map.drawing(zoom), `zoom ${zoom}`).toEqual(["base", "protomaps"]);
  });

  test(`after ${FAILURE_THRESHOLD} tile errors in a row; fewer do not switch, and a loaded tile starts the count again`, () => {
    const map = new FakeMap(8);
    const watch = watchBasemap(map);
    const omt = SOURCE_IDS.openmaptiles;
    for (let i = 1; i < FAILURE_THRESHOLD; i += 1) map.fire("error", tileError(omt));
    expect(watch.mode).toBe("full");
    map.fire("data", tileLoaded(omt));
    for (let i = 1; i < FAILURE_THRESHOLD; i += 1) map.fire("error", tileError(omt));
    expect(watch.mode).toBe("full");
    map.fire("error", tileError(omt));
    expect(watch.mode).toBe("own-only");
    expect(FAILURE_THRESHOLD).toBe(3);
  });
});

describe("if our own file cannot be read, OpenFreeMap serves every zoom", () => {
  test("when the file's header fails to load, OpenFreeMap is added at once, even at the whole-globe view", () => {
    const map = new FakeMap(2);
    const watch = watchBasemap(map);
    map.fire("error", sourceError(SOURCE_IDS.protomaps));
    expect(watch.mode).toBe("openfreemap-only");
    expect(map.hasOpenFreeMap()).toBe(true);
    for (const zoom of [0, 2, 6, SEAM_ZOOM, 9, 14]) expect(map.drawing(zoom), `zoom ${zoom}`).toEqual(["base", "openmaptiles"]);
  });

  test(`after ${FAILURE_THRESHOLD} of its tiles fail in a row (the r2.dev address is rate-limited)`, () => {
    const map = new FakeMap(4);
    const watch = watchBasemap(map);
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) map.fire("error", tileError(SOURCE_IDS.protomaps));
    expect(watch.mode).toBe("openfreemap-only");
    expect(map.drawing(4)).toEqual(["base", "openmaptiles"]);
  });
});

describe("the rest of the rules", () => {
  test("if both fail, only the ocean background is left", () => {
    const map = new FakeMap(8);
    const watch = watchBasemap(map);
    map.fire("error", sourceError(SOURCE_IDS.openmaptiles));
    map.fire("error", sourceError(SOURCE_IDS.protomaps));
    expect(watch.mode).toBe("none");
    for (const zoom of [0, 6, 9]) expect(map.drawing(zoom)).toEqual(["base"]);
  });

  test("a failed source is not tried again within the visit", () => {
    const map = new FakeMap(8);
    const watch = watchBasemap(map);
    map.fire("error", sourceError(SOURCE_IDS.openmaptiles));
    for (let i = 0; i < 10; i += 1) map.fire("data", tileLoaded(SOURCE_IDS.openmaptiles));
    map.zoomTo(10);
    expect(watch.mode).toBe("own-only");
    expect(map.drawing(10)).toEqual(["base", "protomaps"]);
  });

  test("errors from any other source (the washes, the discs) change nothing", () => {
    const map = new FakeMap(8);
    const watch = watchBasemap(map);
    for (let i = 0; i < 10; i += 1) {
      map.fire("error", tileError(SOURCE_IDS.geo));
      map.fire("error", sourceError("discs"));
      map.fire("error", { error: new Error("a style error with no source") });
    }
    expect(watch.mode).toBe("full");
  });

  test("each change of mode is reported once", () => {
    const map = new FakeMap(8);
    const modes: BasemapMode[] = [];
    watchBasemap(map, { onModeChange: (mode) => modes.push(mode) });
    map.fire("error", sourceError(SOURCE_IDS.openmaptiles));
    map.fire("error", sourceError(SOURCE_IDS.openmaptiles));
    map.fire("error", sourceError(SOURCE_IDS.protomaps));
    expect(modes).toEqual(["own-only", "none"]);
  });

  test("stop() removes every listener and leaves the layers as they are", () => {
    const map = new FakeMap(2);
    const watch = watchBasemap(map);
    watch.stop();
    expect([...map.listeners.values()].every((set) => set.size === 0)).toBe(true);
    map.fire("error", sourceError(SOURCE_IDS.protomaps));
    map.zoomTo(9);
    expect(watch.mode).toBe("full");
    expect(map.hasOpenFreeMap()).toBe(false);
  });
});
