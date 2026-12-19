// Loaded after the SVG paints. The first route contains neither the renderer nor the worker.
import { deepFieldStyle, pinnedUrls, watchBasemap, type BasemapMode } from "@globalens/basemap";
import { strings } from "@globalens/ui";
import { addProtocol, getVersion, Map as LibreMap, Marker, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { createLensCap } from "@globalens/lens/cap";
import { EARTH_RADIUS_KM, MAX_APERTURE_KM, MIN_APERTURE_KM } from "./geometry";
import { vectorsFor, type CoverageEntry } from "./coverage";
import { addGlobeLabels, labelCentreCity } from "./country-labels";
import { nearbyCity, zoneAnchor, type Place } from "./places";
import { coordinatesAt } from "./news-point";
import { findStoryPoint, storyId, type StoryPoint, type StoryId } from "./story-point";
import styles from "./stage.module.css";
import type { AreaCode } from "../lens/areas";
import { createWashes } from "./washes";
import { readView, replaceView, withCamera } from "./view-state";
import { createTopicPoints } from "./topic-points";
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
  onPreview(point: StoryPoint | null, pinned: boolean): void;
  onPick(id: StoryId | null): void;
  onExplore(): void;
  onCamera(sample: CameraSample, moving: boolean): void;
  onReady(ready: boolean): void;
  toggleTiming(): void;
  onMode(mode: BasemapMode): void;
}

// A protocol belongs to MapLibre's module, and can share its PMTiles header and directory cache.
const protocol = new Protocol();
addProtocol("pmtiles", protocol.tile);
setWorkerUrl(new URL(`/globe/worker-${getVersion()}.js`, location.origin).href);

export function mountMap({ container, viewport, ring, base, center, onCamera, onAreas, onPlace, onReady, onMode, onPreview, onPick, onExplore, toggleTiming }: Options) {
  const style = deepFieldStyle(pinnedUrls(base));
  const initial = readView(new URL(location.href));
  let openingCenter = center;
  if (!initial.center) {
    // Fetch the opening tiles near the same offline anchor used to select a published point.
    const anchor = zoneAnchor(Intl.DateTimeFormat().resolvedOptions().timeZone, center[0]);
    openingCenter = [anchor.longitude, anchor.latitude];
  }
  // Preserve full-resolution text and controls. Only the map’s pixel budget changes on
  // compact screens, where a 3x canvas would shade four times as many pixels as 1.5x.
  const compact = matchMedia("(max-width: 767px)");
  const mapDpr = () => compact.matches ? Math.min(devicePixelRatio, 1.5) : devicePixelRatio;
  const map = new LibreMap({
    pixelRatio: mapDpr(), container, center: initial.center ?? openingCenter, zoom: initial.zoom ?? 2, minZoom: 0, maxZoom: 16, maxPitch: 0, pitchWithRotate: false,
    // The reader zooms by ring size, so Shift+drag pans; MapLibre's box-zoom outline style is not loaded.
    dragRotate: false, touchPitch: false, boxZoom: false, trackResize: false, attributionControl: false, canvasContextAttributes: { antialias: true },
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
  const stage = container.parentElement;
  const halfFovTangent = Math.tan(map.getVerticalFieldOfView() * Math.PI / 360);
  let width = container.clientWidth;
  let height = container.clientHeight;
  function alignFieldOfView() {
    const fullHeight = stage?.clientHeight ?? 0;
    if (fullHeight === 0 || height === 0) return;
    // Keep the original focal length in CSS pixels after clipping the canvas.
    // MapLibre computes it as height / (2 * tan(vertical field of view / 2)).
    map.setVerticalFieldOfView(Math.atan(halfFovTangent * height / fullHeight) * 360 / Math.PI);
  }
  function resizeMap() {
    const nextWidth = container.clientWidth;
    const nextHeight = container.clientHeight;
    if (nextWidth === 0 || nextHeight === 0) return false;
    const pixelRatio = mapDpr();
    const ratioChanged = map.getPixelRatio() !== pixelRatio;
    const resized = ratioChanged || width !== nextWidth || height !== nextHeight;
    if (ratioChanged) map.setPixelRatio(pixelRatio);
    else if (resized) map.resize();
    width = nextWidth;
    height = nextHeight;
    alignFieldOfView();
    return resized;
  }
  // The constructor sized the canvas. Only its projection needs to change before the style loads.
  alignFieldOfView();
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
  const empty = [] as const;
  let topicRows: readonly StoryId[] | null = null;
  let topicPoints: ReturnType<typeof createTopicPoints> | undefined;
  let language: number | null = initial.language;
  let lastLanguage: number | null | undefined;
  let moved = false;
  let lastMovingSample = -Infinity;
  let lastCity: {longitude:number; latitude:number; place:Place | null} | null = null;
  let labelledPlace: Place | null = null;
  let lastCamera: CameraSample | undefined;
  let lastSettled: CameraSample | undefined;
  let sharedRadiusKm: number | null = null;
  let lastEntries: readonly CoverageEntry[] | undefined;

  let navigationStarted = !!initial.center;
  let preview: StoryPoint | null = null;
  let pinned = false;
  let hoverTimer: number | undefined;
  let marker: Marker | null = null;

  function placePinnedCard() {
    if (!pinned || !marker) return;
    const y = map.project(marker.getLngLat()).y;
    viewport.style.setProperty("--gl-pin-y", `${y}px`);
    // The map credits take some room below the marker.
    viewport.dataset.pinCard = y >= viewport.clientHeight * 0.4 ? "above" : "below";
  }

  function highlight(point: StoryPoint | null) {
    if (!point) { marker?.remove(); marker = null; return; }
    const {longitude, latitude} = coordinatesAt(vectorsFor(point.entry), point.row);
    if (!marker) {
      const element = document.createElement("div");
      element.className = styles.marker ?? "";
      element.setAttribute("aria-hidden","true");
      marker = new Marker({element, opacityWhenCovered:"0"}).setLngLat([longitude, latitude]).addTo(map);
    } else marker.setLngLat([longitude, latitude]);
  }
  function inspect(point: StoryPoint | null, pin: boolean) {
    window.clearTimeout(hoverTimer);
    if (pinned === pin && point?.entry === preview?.entry && point?.row === preview?.row) return;
    pinned = pin;
    preview = point;
    highlight(point);
    placePinnedCard();
    onPreview(point, pin);
    if (pin || !point) onPick(point ? storyId(point) : null);
  }
  function openPoint(point: StoryPoint) {
    const {longitude, latitude} = coordinatesAt(vectorsFor(point.entry), point.row);
    navigationStarted = true;
    onExplore();
    // Listed topic results already lie inside the ring. Recentring would replace the query being inspected.
    if (topicRows === null) map.jumpTo({center:[longitude, latitude]});
    inspect(point, true);
  }
  function clearHover() {
    window.clearTimeout(hoverTimer);
    if (!pinned && preview) inspect(null, false);
    map.getCanvas().style.cursor = "";
  }
  map.getCanvas().addEventListener("mouseleave",clearHover);

  function drawLights(camera: CameraSample) {
    const visible = topicRows === null ? entries : empty;
    if (!lights || (lastCamera?.longitude === camera.longitude && lastCamera.latitude === camera.latitude &&
        lastCamera.radiusKm === camera.radiusKm && lastEntries === visible && lastLanguage === language)) return;
    lastCamera = camera;
    lastEntries = visible;
    const cap = createLensCap(camera.longitude, camera.latitude, camera.radiusKm / EARTH_RADIUS_KM);
    lastLanguage = language;
    lights.draw(visible, cap, language);
  }


  function setTopicRows(rows: readonly StoryId[] | null) {
    const changedMode = (rows === null) !== (topicRows === null);
    if (rows === topicRows && loaded) return;
    topicRows = rows;
    if (!loaded) return;
    if (changedMode) {
      washes?.showCounts(rows === null);
      drawLights(sample());
    }
    if (rows?.length && !topicPoints) topicPoints = createTopicPoints(map);
    topicPoints?.update(entries, rows ?? empty);
    if (rows !== null && (!preview || !topicPoints?.find(storyId(preview)))) {
      inspect(null, false);
      highlight(null);
    }
  }

  function pick(x:number,y:number,radius:number) {
    return topicRows === null ? lights?.pick(x,y,radius) : topicPoints?.pick(x,y,radius);
  }

  function findPoint(id: StoryId) {
    return topicRows === null ? findStoryPoint(entries,id) : topicPoints?.find(id);
  }

  function ringPixels() {
    // The ring and map share a center. MapLibre rounds the canvas size to whole CSS pixels.
    return {cx: container.clientWidth / 2, cy: container.clientHeight / 2, radius: ring.getBoundingClientRect().width / 2};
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
  function fitAperture(targetKm: number, toleranceKm = Math.min(0.2, targetKm * 0.01)) {
    for (let i = 0; i < 12; i++) {
      const { radiusKm, zoom } = sample();
      if (!(radiusKm > 0) || Math.abs(radiusKm - targetKm) < toleranceKm) break;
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
    if (radiusKm < MIN_APERTURE_KM - 0.02) fitAperture(MIN_APERTURE_KM);
    adjusting = false;
    placePinnedCard();
    const camera = sample();
    // A layout change solves for the previous geographic radius on the resized canvas.
    // Retain the intended aperture when the projection reaches its five-metre tolerance.
    if (sharedRadiusKm !== null && Math.abs(camera.radiusKm - sharedRadiusKm) <= 0.005) camera.radiusKm = sharedRadiusKm;
    const sameCenter = lastSettled && Math.abs(lastSettled.longitude-camera.longitude) < 1e-8 &&
      Math.abs(lastSettled.latitude-camera.latitude) < 1e-8;
    if (sameCenter && lastSettled) {
      camera.longitude = lastSettled.longitude;
      camera.latitude = lastSettled.latitude;
    }
    const sameAperture = sameCenter && lastSettled?.radiusKm === camera.radiusKm;
    lastMovingSample = -Infinity;
    drawLights(camera);
    // Tile completion can settle the same view repeatedly. Still refresh geographic
    // coverage below, but only publish a new camera or the end of an actual movement.
    if (moved || lastSettled?.longitude !== camera.longitude || lastSettled.latitude !== camera.latitude ||
        lastSettled.zoom !== camera.zoom || lastSettled.radiusKm !== camera.radiusKm) {
      lastSettled = camera;
      onCamera(camera, false);
    }
    if (moved) {
      moved = false;
      replaceView(url => withCamera(url, camera));
    }
    if (washes) {
      const {cx, cy, radius} = ringPixels();
      const view = washes.view([cx, cy], radius);
      if (view.place !== null || !sameAperture) onAreas(view.codes);
      if (!lastCity || lastCity.longitude !== camera.longitude || lastCity.latitude !== camera.latitude) {
        lastCity = {longitude:camera.longitude, latitude:camera.latitude, place:nearbyCity(camera.longitude, camera.latitude)};
      }
      if (lastCity.place || view.place !== null || !sameCenter) onPlace(lastCity.place?.name ?? view.place);
      // At planetary scales, the nearest city's tile label is usually absent. Point
      // the reader at its actual coordinates, even in a dense cluster of stories.
      const place = camera.zoom < 3.5 ? lastCity.place : null;
      if (labelledPlace !== place) {
        labelledPlace = place;
        labelCentreCity(map, place);
      }
    }
  }

  function align() {
    if (!loaded || adjusting) return;
    // Layout changes move the controls around the current selection. Keep the same
    // geographic ring when a drawer, timeline or viewport changes its pixel radius.
    const target = sharedRadiusKm ?? lastSettled?.radiusKm;
    adjusting = true;
    const resized = resizeMap();
    if (container.clientHeight > 0 && target !== undefined) {
      sharedRadiusKm = target;
      fitAperture(target, 0.005);
    }
    adjusting = false;
    settle();
    // A backing canvas resize clears its pixels. Paint the fitted view before
    // the browser presents the new drawer or timeline layout.
    if (resized) map.redraw();
    if (lastSettled && readView(new URL(location.href)).center) {
      const camera = lastSettled;
      replaceView(url => withCamera(url, camera));
    }
  }

  function restore() {
    if (!loaded) return;
    const saved = readView(new URL(location.href));
    sharedRadiusKm = saved.radiusKm;
    adjusting = true;
    moved = false;
    map.stop();
    resizeMap();
    map.jumpTo({center: saved.center ?? openingCenter, zoom: saved.zoom ?? 2});
    if (sharedRadiusKm !== null) fitAperture(sharedRadiusKm, 0.005);
    else if (saved.zoom === null) fitAperture(MAX_APERTURE_KM);
    adjusting = false;
    settle();
  }

  const restoreHistory = () => {
    navigationStarted = !!readView(new URL(location.href)).center;
    inspect(null, false);
    restore();
  };
  const resize = new ResizeObserver(align);
  resize.observe(viewport);
  if (stage) resize.observe(stage);
  compact.addEventListener("change", align);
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
    map.moveLayer("graticule");
    map.moveLayer("deep-field/pm/places");
    addGlobeLabels(map);
    lights = createLights(map);
    loaded = true;
    const initialRows = topicRows;
    topicRows = null;
    setTopicRows(initialRows);
    restore();
    watch = watchBasemap(map, { onModeChange(mode) { onMode(mode); onReady(mode !== "none"); } });
    settle();
  });
  map.on("idle", () => {
    if (loaded) { onReady(watch?.mode !== "none"); settle(); }
  });
  map.on("movestart", event => {
    // MapLibre emits movestart for canvas resize as well as navigation. Rotation or
    // a drawer change preserves a pinned story at its geographic point.
    if (event.originalEvent && event.originalEvent.type !== "resize" && !adjusting) {
      navigationStarted = true;
      onExplore();
      inspect(null, false);
    } else clearHover();
  });
  map.on("move", () => {
    if (!loaded || adjusting) return;
    sharedRadiusKm = null;
    moved = true;
    if (topicRows?.length) setTopicRows(empty);
    // MapLibre animates continuously. Sampling the projected ring and rebuilding per-shard
    // uniforms on every touch event needlessly competes with placement and tile drawing.
    // Settle always publishes the exact final projection.
    const now = performance.now();
    if (now - lastMovingSample < (compact.matches ? 50 : 24)) return;
    lastMovingSample = now;
    const camera = sample();
    drawLights(camera);
    onCamera(camera, true);
  });
  map.on("moveend", settle);
  map.on("webglcontextlost", () => onReady(false));
  map.on("wheel", event => {
    const {ctrlKey, deltaMode, deltaY, clientX, clientY} = event.originalEvent;
    if (compact.matches || ctrlKey || deltaY === 0) return;
    const {left, top} = map.getCanvas().getBoundingClientRect();
    const point: [number, number] = [clientX - left, clientY - top];
    // MapLibre unprojects empty space to the nearest horizon point. Reproject it to
    // distinguish the canvas around the globe without relying on its internal camera.
    const surface = map.project(map.unproject(point));
    if (Math.hypot(surface.x - point[0], surface.y - point[1]) <= 1) return;
    event.preventDefault();
    const paper = document.getElementById("reader-headlines");
    if (!paper) return;
    const pixelsPerUnit = deltaMode === WheelEvent.DOM_DELTA_PAGE ? paper.clientHeight :
      deltaMode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(paper).lineHeight) || 16 : 1;
    paper.scrollBy({top:deltaY * pixelsPerUnit, behavior:"instant"});
  });
  map.on("mousemove", event => {
    if (pinned || map.isMoving()) return;
    window.clearTimeout(hoverTimer);
    const {x,y} = event.point;
    hoverTimer = window.setTimeout(() => {
      const point = pick(x,y,6) ?? null;
      map.getCanvas().style.cursor = point ? "pointer" : "";
      inspect(point, false);
    }, 110);
  });
  map.on("click", event => {
    navigationStarted = true;
    onExplore();
    const point = pick(event.point.x,event.point.y,9);
    if (point) openPoint(point);
    else { inspect(null, false); map.jumpTo({center:event.lngLat}); }
  });
  const keyboard = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey && event.key.toLowerCase() === "p") {
      event.preventDefault();
      if (!event.repeat) toggleTiming();
      return;
    }
    if (event.key.startsWith("Arrow") || ["[","]","+","-","="].includes(event.key)) { navigationStarted = true; onExplore(); }
    if (event.key.startsWith("Arrow")) {
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 72 : 8;
      const x = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const y = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      map.panBy([x, y], {duration:0}, {originalEvent:event});
      return;
    }
    if (event.key === "Escape") { inspect(null, false); return; }
    if (event.key !== "[" && event.key !== "]") return;
    event.preventDefault();
    map.setZoom(map.getZoom() + (event.key === "[" ? 0.5 : -0.5));
  };
  map.getCanvas().addEventListener("keydown", keyboard);
  return {
    restoreHistory,
    setTopicRows,
    setOpening(longitude: number, latitude: number) {
      if (navigationStarted || readView(new URL(location.href)).center) return;
      openingCenter = [longitude, latitude];
      if (loaded) {
        adjusting = true;
        map.jumpTo({center:openingCenter});
        fitAperture(MAX_APERTURE_KM);
        adjusting = false;
        settle();
      }
    },
    goToPlace() {
      navigationStarted = true;
      onExplore();
      inspect(null, false);
      restore();
      const camera = lastSettled;
      if (loaded && camera) replaceView(url => withCamera(url, camera));
    },
    showStory(id: StoryId, keepCamera = false) {
      const point = findPoint(id);
      if (!point) return false;
      if (keepCamera) {
        onExplore();
        inspect(point, true);
      } else openPoint(point);
      return true;
    },
    highlightStory(id: StoryId | null) {
      if (!pinned) highlight(id ? findPoint(id) ?? null : preview);
    },
    dismiss(focusMap = true) {
      inspect(null, false);
      if (focusMap) map.getCanvas().focus({preventScroll:true});
    },
    zoomBy(delta: number) { navigationStarted = true; onExplore(); map.setZoom(map.getZoom() + delta); },
    setEntries(next: readonly CoverageEntry[], selectedLanguage: number | null) {
    if (topicRows?.length && (next !== entries || selectedLanguage !== language)) setTopicRows(empty);
    if (preview) {
      const retained = next.includes(preview.entry) ? preview : findStoryPoint(next, storyId(preview));
      if (!retained || selectedLanguage !== null && retained.entry.data.points.lang[retained.row] !== selectedLanguage) inspect(null, false);
      else if (retained !== preview) inspect(retained, pinned);
    }
    language = selectedLanguage;
    entries = next;
    if (loaded) {
      washes?.update(entries, language);
      drawLights(sample());
      if (!map.isMoving()) settle();
    }
  }, destroy() {
    resize.disconnect();
    compact.removeEventListener("change", align);
    window.clearTimeout(hoverTimer);
    marker?.remove();
    map.getCanvas().removeEventListener("mouseleave",clearHover);
    watch?.stop();
    topicPoints?.destroy();
    lights?.destroy();
    map.getCanvas().removeEventListener("keydown", keyboard);
    map.remove();
    stopDetailTiles();
  } };
}
