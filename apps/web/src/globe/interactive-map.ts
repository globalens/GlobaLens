// Loaded after the SVG paints. The first route contains neither the renderer nor the worker.
import { deepFieldStyle, pinnedUrls, watchBasemap, type BasemapMode } from "@globalens/basemap";
import { strings } from "@globalens/ui";
import { addProtocol, getVersion, Map as LibreMap, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import { createLensCap } from "@globalens/lens/cap";
import { EARTH_RADIUS_KM, MAX_APERTURE_KM } from "./geometry";
import type { CoverageEntry } from "./coverage";
import type { AreaCode } from "../lens/areas";
import { createWashes } from "./washes";
import { readView, replaceView, withCamera } from "./view-state";
import { createLights } from "./lights";
import { watchDetailTiles } from "./detail-tiles";

export interface CameraSample {
  longitude: number;
  latitude: number;
  radiusKm: number;
  zoom: number;
}

interface Options {
  container: HTMLDivElement;
  viewport: HTMLElement;
  ring: HTMLElement;
  base: string;
  center: [number, number];
  onAreas(codes: readonly AreaCode[]): void;
  onPlace(name: string | null): void;
  onCamera(sample: CameraSample, moving: boolean): void;
  onReady(ready: boolean): void;
  onMode(mode: BasemapMode): void;
}

// A protocol belongs to MapLibre's module, and can share its PMTiles header and directory cache.
const protocol = new Protocol();
addProtocol("pmtiles", protocol.tile);
setWorkerUrl(new URL(`/globe/worker-${getVersion()}.js`, location.origin).href);

export function mountMap({ container, viewport, ring, base, center, onCamera, onAreas, onPlace, onReady, onMode }: Options) {
  const style = deepFieldStyle(pinnedUrls(base));
  const initial = readView(new URL(location.href));
  const map = new LibreMap({
    container, center: initial.center ?? center, zoom: initial.zoom ?? 2, minZoom: 0, maxZoom: 16, maxPitch: 0, pitchWithRotate: false,
    dragRotate: false, touchPitch: false, attributionControl: false, canvasContextAttributes: { antialias: true },
    style: {
      ...style,
      sky: {
        "sky-color": "#030509", "horizon-color": "#030509", "fog-color": "#030910",
        "sky-horizon-blend": 0, "horizon-fog-blend": 0, "fog-ground-blend": 0,
        "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.23, 3, 0.17, 5, 0],
      },
      projection: { type: "globe" },
    } as StyleSpecification,
    locale: { "Map.Title": strings.globe.interactive, "Map.Description": strings.globe.instructions },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.getCanvas().setAttribute("aria-label", strings.globe.interactive);
  let watch: ReturnType<typeof watchBasemap> | undefined;
  const stopDetailTiles = watchDetailTiles(map, () => watch?.detailTilesMissing());
  let adjusting = false;
  let loaded = false;
  let entries: readonly CoverageEntry[] = [];
  let washes: ReturnType<typeof createWashes> | undefined;
  let lights: ReturnType<typeof createLights> | undefined;
  let language: number | null = initial.language;
  let lastLanguage: number | null | undefined;
  let moved = false;
  let lastCamera: CameraSample | undefined;
  let lastEntries: readonly CoverageEntry[] | undefined;

  function drawLights(camera: CameraSample) {
    if (!lights || (lastCamera?.longitude === camera.longitude && lastCamera.latitude === camera.latitude &&
        lastCamera.radiusKm === camera.radiusKm && lastEntries === entries && lastLanguage === language)) return;
    lastCamera = camera;
    lastEntries = entries;
    const cap = createLensCap(camera.longitude, camera.latitude, camera.radiusKm / EARTH_RADIUS_KM);
    lastLanguage = language;
    lights.draw(entries, cap, language);
  }


  function ringPixels() {
    const box = container.getBoundingClientRect();
    const rim = ring.getBoundingClientRect();
    const cx = rim.left + rim.width / 2 - box.left;
    const cy = rim.top + rim.height / 2 - box.top;
    return {cx, cy, radius: rim.width / 2};
  }

  function sample(): CameraSample {
    const {cx, cy, radius} = ringPixels();
    const center = map.unproject([cx, cy]).wrap();
    const edge = map.unproject([cx + radius, cy]);
    const radiusKm = center.distanceTo(edge) / 1000;
    return { longitude: center.lng, latitude: center.lat, radiusKm, zoom: map.getZoom() };
  }

  // Solve against MapLibre's current projection. Camera latitude and the globe-to-flat
  // transition affect what a CSS pixel covers. Re-sample after each bounded correction.
  function fitAperture(targetKm: number) {
    for (let i = 0; i < 12; i++) {
      const { radiusKm, zoom } = sample();
      if (!(radiusKm > 0) || Math.abs(radiusKm - targetKm) < 0.2) break;
      const change = Math.max(-2, Math.min(2, Math.log2(radiusKm / targetKm)));
      map.setZoom(zoom + change);
      if (map.getZoom() === zoom) break;
    }
  }

  function settle() {
    if (!loaded || adjusting) return;
    adjusting = true;
    const { radiusKm } = sample();
    if (radiusKm > MAX_APERTURE_KM + 0.2) fitAperture(MAX_APERTURE_KM);
    if (radiusKm < 25 - 0.2) fitAperture(25);
    adjusting = false;
    const camera = sample();
    drawLights(camera);
    onCamera(camera, false);
    if (moved) {
      moved = false;
      replaceView(url => withCamera(url, camera));
    }
    if (washes) {
      const {cx, cy, radius} = ringPixels();
      const view = washes.view([cx, cy], radius);
      onAreas(view.codes);
      onPlace(view.place);
    }
  }

  function align() {
    if (!loaded || adjusting) return;
    adjusting = true;
    map.resize();
    adjusting = false;
    settle();
  }

  function restore() {
    if (!loaded) return;
    const saved = readView(new URL(location.href));
    adjusting = true;
    moved = false;
    map.stop();
    map.resize();
    map.jumpTo({center: saved.center ?? center, zoom: saved.zoom ?? 2});
    if (saved.zoom === null) fitAperture(MAX_APERTURE_KM);
    adjusting = false;
    settle();
  }

  window.addEventListener("popstate", restore);
  const resize = new ResizeObserver(align);
  resize.observe(viewport);
  map.once("style.load", () => {
    // Match the quiet 15-degree graticule in the approved first paint.
    const lines: number[][][] = [];
    for (let lon = -180; lon < 180; lon += 15) {
      lines.push(Array.from({length: 61}, (_, i) => [lon, -89.9 + i * 179.8 / 60]));
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      lines.push(Array.from({length: 121}, (_, i) => [-180 + i * 3, lat]));
    }
    map.addSource("graticule", {type:"geojson", data:{type:"MultiLineString", coordinates:lines}});
    map.addLayer({id:"graticule", type:"line", source:"graticule", maxzoom:5,
      paint: {"line-color":"#2C3742", "line-width":0.7,
        "line-opacity":["interpolate", ["linear"], ["zoom"], 0, 0.55, 3, 0.4, 5, 0]}});
    washes = createWashes(map);
    washes.update(entries, language);
    lights = createLights(map);
    loaded = true;
    restore();
    watch = watchBasemap(map, { onModeChange(mode) { onMode(mode); onReady(mode !== "none"); } });
    settle();
  });
  map.on("idle", () => {
    if (loaded) { onReady(watch?.mode !== "none"); settle(); }
  });
  map.on("move", () => {
    if (!loaded || adjusting) return;
    moved = true;
    const camera = sample();
    drawLights(camera);
    onCamera(camera, true);
  });
  map.on("moveend", settle);
  map.on("webglcontextlost", () => onReady(false));
  map.on("click", (event) => map.jumpTo({ center: event.lngLat }));
  const keyboard = (event: KeyboardEvent) => {
    if (event.key !== "[" && event.key !== "]") return;
    event.preventDefault();
    map.setZoom(map.getZoom() + (event.key === "[" ? 0.5 : -0.5));
  };
  map.getCanvas().addEventListener("keydown", keyboard);
  return { setEntries(next: readonly CoverageEntry[], selectedLanguage: number | null) {
    language = selectedLanguage;
    entries = next;
    if (loaded) {
      washes?.update(entries, language);
      drawLights(sample());
      if (!map.isMoving()) settle();
    }
  }, destroy() {
    resize.disconnect();
    window.removeEventListener("popstate", restore);
    watch?.stop();
    lights?.destroy();
    map.getCanvas().removeEventListener("keydown", keyboard);
    map.remove();
    stopDetailTiles();
  } };
}
