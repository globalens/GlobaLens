// Loaded after the SVG paints. The first route contains neither the renderer nor the worker.
import { deepFieldStyle, pinnedUrls, SOURCE_IDS, watchBasemap, type BasemapMode } from "@globalens/basemap";
import { strings } from "@globalens/ui";
import { addProtocol, getVersion, LngLat, Map as LibreMap, Marker, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { createLensCap } from "@globalens/lens/cap";
import { createCamera, type CameraSample } from "./camera";
import { addGraticule } from "./graticule";
import { mapKeys } from "./keyboard";
import { easeFlight, easeNudge, flightCurve, flightDuration } from "./flight";
import { COMPACT_QUERY, EARTH_RADIUS_KM, MAX_APERTURE_KM } from "./geometry";
import { type CoverageEntry } from "./coverage";
import { addGlobeLabels, labelCentreCity } from "./country-labels";
import { createPinLabel } from "./pin-label";
import { nearbyCity, reachOf, SMALL_RING_KM, zoneAnchor, type Place } from "./places";
import { takePress } from "./first-paint";
import { dismissListPlace } from "../reader/world-history";
import { type Coordinates } from "./news-point";
import { findStoryPoint, lightPlace, storyId, type Light, type ListedStory, type StoryId } from "./story-point";
import styles from "./stage.module.css";
import type { AreaCode } from "../lens/areas";
import { createWashes } from "./washes";
import { flushCamera, readView, saveCamera } from "./view-state";
import { createTopicPoints } from "./topic-points";
import { createLights } from "./lights";
import { watchDetailTiles } from "./detail-tiles";

export type { CameraSample };
/** Turning follows a hand or a key. Flying heads for a destination that is already published. */
export type CameraPhase = "still" | "turning" | "flying";

/** A move in progress. `place` puts the camera at its end, and can be solved again after a resize. */
interface Flight {
  place(): void;
  camera: CameraSample;
  /** The newspaper already shows the destination. */
  announced: boolean;
  radiusKm: number | null;
  /** The opening waits for the placeholder to dissolve into the map. */
  waiting: boolean;
}

// The placeholder dissolves in 400 ms. The first published city usually arrives within a second.
const DISSOLVE_MS = 450;
const OPENING_WAIT_MS = 1500;

/** The globe radius that .rim is drawn for (stage.module.css). */
const RIM_PX = 500;
interface Options {
  container: HTMLDivElement;
  placeholder: HTMLElement | null;
  viewport: HTMLElement;
  ring: HTMLElement;
  rim: HTMLElement;
  base: string;
  center: [number, number];
  onAreas(codes: readonly AreaCode[]): void;
  onPlace(name: string | null): void;
  onPreview(point: Light | null, pinned: boolean): void;
  onPick(id: StoryId | null): void;
  /** A click on the light of a listed headline whose hour is not loaded. */
  /** A light was pressed. Its pin follows. */
  onLight(story: StoryId): void;
  onExplore(): void;
  onCamera(sample: CameraSample, phase: CameraPhase): void;
  /** Where a flight will land, sent as it departs so the newspaper can load on the way. */
  onDestination(sample: CameraSample): void;
  onReady(ready: boolean): void;
  toggleTiming(): void;
  onMode(mode: BasemapMode): void;
}

// A protocol belongs to MapLibre's module, and can share its PMTiles header and directory cache.
const protocol = new Protocol();
addProtocol("pmtiles", protocol.tile);
setWorkerUrl(new URL(`/globe/worker-${getVersion()}.js`, location.origin).href);

export function mountMap({ container, placeholder, viewport, ring, rim, base, center, onCamera, onDestination, onAreas, onPlace, onReady, onMode, onPreview, onPick, onLight, onExplore, toggleTiming }: Options) {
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
  const compact = matchMedia(COMPACT_QUERY);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const mapDpr = () => compact.matches ? Math.min(devicePixelRatio, 1.5) : devicePixelRatio;
  const map = new LibreMap({
    pixelRatio: mapDpr(), container, center, zoom: 2, minZoom: 0, maxZoom: 16, maxPitch: 0, pitchWithRotate: false,
    // The reader zooms by ring size, so Shift+drag pans; MapLibre's box-zoom outline style is not loaded.
    dragRotate: false, touchPitch: false, keyboard: false, boxZoom: false, trackResize: false, attributionControl: false, canvasContextAttributes: { antialias: true },
    style: {
      ...style,
      sky: {
        "sky-color": "#030509", "horizon-color": "#030509", "fog-color": "#030910",
        "sky-horizon-blend": 0, "horizon-fog-blend": 0, "fog-ground-blend": 0,
        // The glow around the globe is the page's (stage.module.css .rim), the same as in the first picture.
        "atmosphere-blend": 0,
      },
      projection: { type: "globe" },
    } as StyleSpecification,
    locale: { "Map.Title": strings.globe.interactive, "Map.Description": strings.globe.instructions },
  });
  const stage = container.parentElement;
  const {ringPixels, sample, fitAperture, clampAperture, alignFieldOfView, placeholderZoom, limb, onGlobe} =
    createCamera(map, {container, ring, placeholder});
  let width = container.clientWidth;
  let height = container.clientHeight;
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
  // Start exactly where the placeholder is, so the map can dissolve in over it.
  map.setZoom(placeholderZoom(center[1]));
  map.touchZoomRotate.disableRotation();
  map.getCanvas().setAttribute("aria-label", strings.globe.interactive);
  let watch: ReturnType<typeof watchBasemap> | undefined;
  const stopDetailTiles = watchDetailTiles(map, () => watch?.detailTilesMissing());
  let adjusting = false;
  let loaded = false;
  let entries: readonly CoverageEntry[] = [];
  let washes: ReturnType<typeof createWashes> | undefined;
  let lights: ReturnType<typeof createLights> | undefined;
  const empty = [] as const;
  let topicRows: readonly ListedStory[] | null = null;
  let topicPoints: ReturnType<typeof createTopicPoints> | undefined;
  let language: number | null = initial.language;
  let lastLanguage: number | null | undefined;
  let moved = false;
  let lastMovingSample = -Infinity;
  let lastCity: {longitude:number; latitude:number; reach:number; place:Place | null} | null = null;
  let labelledPlace: Place | null = null;
  let lastRing = 0;
  let lastCamera: CameraSample | undefined;
  let lastSettled: CameraSample | undefined;
  let sharedRadiusKm: number | null = null;
  let lastEntries: readonly CoverageEntry[] | undefined;

  let flight: Flight | null = null;
  let openingTimer: number | undefined;
  let openingFound = false;
  let navigationStarted = !!initial.center;
  let preview: Light | null = null;
  let pinned = false;
  let hoverTimer: number | undefined;
  let marker: Marker | null = null;
  const pinLabel = createPinLabel(map);

  /** Names come and go with the zoom and the tiles, so this follows every rest of the map. */
  function labelPin() {
    if (!loaded) return;
    topicPoints?.arrange();
    if (!marker) { pinLabel.hide(); return; }
    const {lng, lat} = marker.getLngLat();
    pinLabel.show(lng, lat);
  }

  function placePinnedCard() {
    if (!pinned || !marker) return;
    const y = map.project(marker.getLngLat()).y;
    viewport.style.setProperty("--gl-pin-y", `${y}px`);
    // The map credits take some room below the marker.
    viewport.dataset.pinCard = y >= viewport.clientHeight * 0.4 ? "above" : "below";
  }

  const placeOf = (point: Light | null) => point && lightPlace(point);
  const same = (a: Light | null, b: Light | null) => a === b || !!a && !!b && !("place" in a) && !("place" in b) && a.entry === b.entry && a.row === b.row;
  function highlight(place: Coordinates | null) {
    if (!place) { marker?.remove(); marker = null; labelPin(); return; }
    const {longitude, latitude} = place;
    if (!marker) {
      const element = document.createElement("div");
      element.className = styles.marker ?? "";
      element.setAttribute("aria-hidden","true");
      marker = new Marker({element, opacityWhenCovered:"0"}).setLngLat([longitude, latitude]).addTo(map);
    } else marker.setLngLat([longitude, latitude]);
    labelPin();
  }
  function inspect(point: Light | null, pin: boolean) {
    window.clearTimeout(hoverTimer);
    if (pinned === pin && same(point, preview)) return;
    pinned = pin;
    preview = point;
    highlight(placeOf(point));
    placePinnedCard();
    onPreview(point, pin);
    if (pin || !point) onPick(point ? storyId(point) : null);
  }
  function openPoint(point: Light, wait = false) {
    const {longitude, latitude} = lightPlace(point);
    navigationStarted = true;
    onExplore();
    // Listed topic results already lie inside the ring. Recentring would replace the query being inspected.
    if (topicRows === null) {
      // Keep the size of the area being read. A story link may arrive while its flight is under way.
      const radiusKm = flight?.announced ? flight.camera.radiusKm : sample().radiusKm;
      const camera = flight?.camera ?? lastSettled;
      if (!camera || Math.abs(camera.longitude - longitude) > 1e-4 || Math.abs(camera.latitude - latitude) > 1e-4) {
        travel(() => { map.jumpTo({center:[longitude, latitude]}); fitAperture(radiusKm, 0.005); }, {announce:true, record:true, radiusKm, wait});
      }
    }
    inspect(point, true);
  }
  /** What a click on the globe does: open the light found there, or go to that ground. */
  function visit(ground: LngLat, light: Light | null | undefined, wait = false) {
    navigationStarted = true;
    onExplore();
    if (light) { onLight(storyId(light)); openPoint(light, wait); return; }
    inspect(null, false);
    const radiusKm = flight?.announced ? flight.camera.radiusKm : sample().radiusKm;
    travel(() => { map.jumpTo({center:ground}); fitAperture(radiusKm, 0.005); }, {announce:true, record:true, radiusKm, wait});
  }
  /** Answer a click on the still picture, which stands in for the map until the map has drawn. */
  function answerPress() {
    const press = takePress(document);
    if (!press) return;
    dismissListPlace();
    const ground = new LngLat(press.lng, press.lat);
    const here = map.project(ground);
    const inView = map.unproject(here).distanceTo(ground) < 1000;
    visit(ground, inView ? pick(here.x, here.y, 9) : null, true);
    scheduleOpening();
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


  let topicWords = "";
  function setTopicRows(rows: readonly ListedStory[] | null, topic = topicWords) {
    // The card of a headline that was asked for waits for no list, and goes with its subject.
    if (topic !== topicWords && preview && "place" in preview) inspect(null, false);
    topicWords = topic;
    const changedMode = (rows === null) !== (topicRows === null);
    if (rows === topicRows && loaded) return;
    topicRows = rows;
    if (!loaded) return;
    if (changedMode) {
      washes?.showCounts(rows === null);
      drawLights(sample());
    }
    if (rows?.length && !topicPoints) topicPoints = createTopicPoints(map);
    topicPoints?.update(entries, rows);
    if (rows !== null && (!preview || !("place" in preview) && !topicPoints?.find(storyId(preview)))) {
      inspect(null, false);
      highlight(null);
    }
  }

  function pick(x:number,y:number,radius:number) {
    return topicRows === null ? lights?.pick(x,y,radius) : topicPoints?.pick(x,y,radius);
  }

  function findPoint(id: StoryId): Light | null {
    if (topicRows === null) return findStoryPoint(entries,id);
    // A link can name a copy of a listed headline. The list has to be there first.
    return topicPoints?.opens(id) ?? (topicRows.length ? findStoryPoint(entries,id) : null);
  }

  /** Look at a view without showing it: every change is undone before the next frame. */
  function solve(place: () => void) {
    adjusting = true;
    const from = {center:map.getCenter(), zoom:map.getZoom()};
    place();
    clampAperture();
    const camera = sample();
    const floor = placeholderZoom(camera.latitude);
    map.jumpTo(from);
    adjusting = false;
    return {camera, floor};
  }

  /**
   * Move to the view that `place` sets up. An announced move publishes its destination at once and
   * lands on it exactly; the others are published when they come to rest.
   */
  function travel(place: () => void, {announce, record = false, radiusKm = null, wait = false}: {
    announce: boolean; record?: boolean; radiusKm?: number | null; wait?: boolean;
  }) {
    window.clearTimeout(openingTimer);
    adjusting = true;
    map.stop();
    adjusting = false;
    flight = null;
    sharedRadiusKm = radiusKm;
    if (reduced.matches) {
      adjusting = true;
      place();
      adjusting = false;
      moved = record || !announce;
      settle();
      // A chosen destination belongs in the address at once. Only a held key has to wait its turn.
      if (record) flushCamera();
      return;
    }
    const {camera, floor} = solve(place);
    if (radiusKm !== null && Math.abs(camera.radiusKm - radiusKm) <= 0.005) camera.radiusKm = radiusKm;
    flight = {place, camera, announced:announce, radiusKm, waiting:wait};
    if (announce) {
      moved = false;
      lastSettled = camera;
      onDestination(camera);
      onAreas([]);
      onPlace(nearbyCity(camera.longitude, camera.latitude, reachOf(camera.radiusKm))?.name ?? null);
      if (record) { saveCamera(camera); flushCamera(); }
    }
    if (wait) return;
    const here = map.getCenter();
    const from = {longitude:here.lng, latitude:here.lat, zoom:map.getZoom()};
    const path = {center:[camera.longitude, camera.latitude] as [number, number], zoom:camera.zoom,
      duration:flightDuration(from, camera)};
    // Rise over a long distance, but never so far that the globe looks smaller than it did at first.
    const curve = announce ? flightCurve(from, camera, {zoom:floor, latitude:camera.latitude}, Math.max(width, height)) : 0;
    if (curve > 0) map.flyTo({...path, curve, easing:easeFlight});
    else map.easeTo({...path, easing:announce ? easeFlight : easeNudge});
  }

  /** A key or a button moves on from where the last one was heading, so repeated presses add up. */
  function nudge(step: () => void) {
    const pending = flight && !flight.announced ? flight.camera : null;
    navigationStarted = true;
    onExplore();
    travel(() => {
      if (pending) map.jumpTo({center:[pending.longitude, pending.latitude], zoom:pending.zoom});
      step();
    }, {announce:false});
  }

  /** The visitor takes over. Stay here instead of travelling on. */
  function interrupt() {
    if (!flight) return;
    window.clearTimeout(openingTimer);
    navigationStarted = true;
    onExplore();
    const {waiting} = flight;
    flight.waiting = false;
    map.stop();
    if (waiting) settle();
  }

  function settle() {
    if (!loaded || adjusting || flight && (flight.waiting || map.isMoving())) return;
    const trip = flight;
    flight = null;
    let camera = sample();
    const arrived = !!trip && Math.abs(camera.zoom - trip.camera.zoom) < 1e-4 &&
      Math.abs(camera.latitude - trip.camera.latitude) < 1e-4 &&
      Math.abs((camera.longitude - trip.camera.longitude + 540) % 360 - 180) < 1e-4;
    if (arrived && trip.announced) camera = trip.camera;
    else {
      if (trip) { sharedRadiusKm = null; moved = true; }
      adjusting = true;
      clampAperture();
      adjusting = false;
      camera = sample();
    }
    placePinnedCard();
    labelPin();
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
    if (trip || moved || lastSettled?.longitude !== camera.longitude || lastSettled.latitude !== camera.latitude ||
        lastSettled.zoom !== camera.zoom || lastSettled.radiusKm !== camera.radiusKm) {
      lastSettled = camera;
      onCamera(camera, "still");
    }
    if (moved) {
      moved = false;
      saveCamera(camera);
    }
    if (washes) {
      const {cx, cy, radius} = ringPixels();
      const view = washes.view([cx, cy], radius);
      if (view.place !== null || !sameAperture) onAreas(view.codes);
      const reach = reachOf(camera.radiusKm), small = camera.radiusKm < SMALL_RING_KM;
      if (!lastCity || lastCity.longitude !== camera.longitude || lastCity.latitude !== camera.latitude || lastCity.reach !== reach) {
        lastCity = {longitude:camera.longitude, latitude:camera.latitude, reach, place:nearbyCity(camera.longitude, camera.latitude, reach)};
      }
      // A small ring stands in a country without being around it. The page looks for a town in it (viewName).
      if (lastCity.place || small || view.place !== null || !sameCenter) onPlace(lastCity.place?.name ?? (small ? null : view.place));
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
    const ringWidth = ringPixels().radius;
    adjusting = true;
    const resized = resizeMap();
    adjusting = false;
    if (flight) {
      if (!resized && ringWidth === lastRing) return;
      lastRing = ringWidth;
      resume();
      // The destination's zoom changed with the layout, and the address already names the destination.
      if (flight?.announced && readView(new URL(location.href)).center) saveCamera(flight.camera);
      if (resized) map.redraw();
      return;
    }
    lastRing = ringWidth;
    adjusting = true;
    if (container.clientHeight > 0 && target !== undefined) {
      sharedRadiusKm = target;
      fitAperture(target, 0.005);
    }
    adjusting = false;
    settle();
    // A backing canvas resize clears its pixels. Paint the fitted view before
    // the browser presents the new drawer or timeline layout.
    if (resized) map.redraw();
    if (lastSettled && readView(new URL(location.href)).center) saveCamera(lastSettled);
  }

  /** Set off again for the same destination, which needs another zoom after a change of layout. */
  function resume() {
    if (!flight) return;
    const {place, announced, radiusKm, waiting} = flight;
    if (waiting) {
      adjusting = true;
      map.jumpTo({center, zoom:placeholderZoom(center[1])});
      adjusting = false;
    }
    travel(place, {announce:announced, radiusKm, wait:waiting});
    if (waiting) scheduleOpening();
  }

  /** The view in the address, or the opening over the visitor's own region. */
  function addressView() {
    const saved = readView(new URL(location.href));
    return {radiusKm:saved.radiusKm, place() {
      const target = saved.center ?? openingCenter;
      // Without an address the globe keeps the placeholder's size, and only turns.
      map.jumpTo({center:target, zoom:saved.zoom ?? placeholderZoom(target[1])});
      if (saved.radiusKm !== null) fitAperture(saved.radiusKm, 0.005);
      else if (saved.center && saved.zoom === null) fitAperture(MAX_APERTURE_KM);
    }};
  }

  // Asked for while the graphics context was lost. The address already names it.
  let postponed: {record: boolean} | null = null;
  function restore(record = false) {
    if (!loaded) { postponed = {record}; return; }
    postponed = null;
    adjusting = true;
    resizeMap();
    adjusting = false;
    const {place, radiusKm} = addressView();
    travel(place, {announce:true, record, radiusKm});
  }

  let readyAt: number | null = null;
  function scheduleOpening() {
    window.clearTimeout(openingTimer);
    if (!flight?.waiting || readyAt === null) return;
    const wait = openingFound || navigationStarted ? DISSOLVE_MS : OPENING_WAIT_MS;
    openingTimer = window.setTimeout(() => {
      if (!flight?.waiting) return;
      const {place, radiusKm} = flight;
      travel(place, {announce:true, radiusKm});
    }, Math.max(0, readyAt + wait - performance.now()));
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
  /** Everything drawn above the basemap that MapLibre does not keep when the browser drops the context. */
  function addCoverage() {
    lights?.destroy();
    lights = createLights(map, () => reduced.matches);
    lastCamera = undefined;
    washes = createWashes(map);
    washes.update(entries, language);
    topicPoints?.destroy();
    topicPoints = undefined;
    loaded = true;
    const rows = topicRows;
    topicRows = null;
    setTopicRows(rows);
    drawLights(sample());
    watch?.stop();
    watch = watchBasemap(map, { onModeChange(mode) { onMode(mode); onReady(mode !== "none"); } });
  }
  map.on("style.load", () => {
    if (map.getSource("graticule")) {
      // The browser restored a lost graphics context, and MapLibre its own layers.
      addCoverage();
      // A search or Back made meanwhile replaces the view, or the flight, that was lost.
      if (postponed) restore(postponed.record);
      else {
        align();
        resume();
      }
      return;
    }
    postponed = null; // The opening reads the address, which already names it.
    addGraticule(map);
    addCoverage();
    map.moveLayer("graticule");
    map.moveLayer("deep-field/pm/places");
    addGlobeLabels(map);
    if (reduced.matches) restore();
    else {
      adjusting = true;
      resizeMap();
      map.jumpTo({center, zoom:placeholderZoom(center[1])});
      adjusting = false;
      const {place, radiusKm} = addressView();
      travel(place, {announce:true, radiusKm, wait:true});
    }
    settle();
  });
  let drawn = false;
  function show() {
    drawn = true;
    onReady(watch?.mode !== "none");
    answerPress();
    if (readyAt !== null) return;
    readyAt = performance.now();
    if (flight?.waiting) onCamera(sample(), "flying");
    scheduleOpening();
  }
  let rimSize = 0;
  function drawRim() {
    const size = limb();
    if (size === rimSize) return;
    rimSize = size;
    // Close up the edge of the globe is far outside the window.
    rim.hidden = !(size > 0) || size > Math.hypot(width, height);
    if (!rim.hidden) rim.style.scale = String(size / RIM_PX);
  }
  map.on("render", () => {
    drawRim();
    // Close views add finer tiles from a public server. It can be slow or silent, and MapLibre is
    // not idle until it answers. The globe opens on our own map, and the finer one joins it later.
    // After a lost graphics context it may also be in flight, and is not idle until it lands.
    if (drawn || !loaded || !map.isSourceLoaded(SOURCE_IDS.protomaps) ||
        readyAt === null && !map.getSource(SOURCE_IDS.openmaptiles)) return;
    show();
    settle();
  });
  map.on("idle", () => {
    if (!loaded) return;
    const first = readyAt === null;
    show();
    if (!first && lights?.changing()) return; // Every frame of a fade ends idle. Its last one settles.
    settle();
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
    const flying = flight?.announced === true;
    if (!flying) {
      sharedRadiusKm = null;
      moved = true;
      if (topicRows?.length) setTopicRows(empty);
    }
    // MapLibre animates continuously. Sampling the projected ring and rebuilding per-shard
    // uniforms on every touch event needlessly competes with placement and tile drawing.
    // Settle always publishes the exact final projection.
    const now = performance.now();
    if (now - lastMovingSample < (compact.matches ? 50 : 24)) return;
    lastMovingSample = now;
    const camera = sample();
    drawLights(camera);
    onCamera(camera, flying ? "flying" : "turning");
    if (flying) placePinnedCard();
  });
  map.on("moveend", settle);
  map.on("webglcontextlost", () => {
    // MapLibre has no style until it restores the context, so nothing may be read from it.
    loaded = drawn = false;
    onReady(false);
  });
  const takeOver = () => interrupt();
  map.getCanvas().addEventListener("pointerdown", takeOver);
  window.addEventListener("pagehide", flushCamera);
  map.on("wheel", event => {
    const {ctrlKey, deltaMode, deltaY, clientX, clientY} = event.originalEvent;
    if (compact.matches || ctrlKey || deltaY === 0) { interrupt(); return; }
    const {left, top} = map.getCanvas().getBoundingClientRect();
    const point: [number, number] = [clientX - left, clientY - top];
    if (onGlobe(point)) { interrupt(); return; }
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
      const light = pick(x,y,6) ?? null;
      map.getCanvas().style.cursor = light ? "pointer" : "";
      inspect(light, false);
    }, 110);
  });
  map.on("click", event => {
    // The space around the globe is not a place. A click there only puts an open story away.
    if (!onGlobe([event.point.x, event.point.y])) { inspect(null, false); return; }
    visit(event.lngLat, pick(event.point.x, event.point.y, 9));
  });
  const keyboard = mapKeys({
    toggleTiming,
    dismiss() { interrupt(); inspect(null, false); },
    pan(x, y) { inspect(null, false); nudge(() => map.panBy([x, y], {duration:0})); },
    zoom(delta) { nudge(() => map.setZoom(map.getZoom() + delta)); },
  });
  map.getCanvas().addEventListener("keydown", keyboard);
  return {
    restoreHistory,
    setTopicRows,
    setOpening(longitude: number, latitude: number) {
      if (navigationStarted || readView(new URL(location.href)).center) return;
      openingCenter = [longitude, latitude];
      openingFound = true;
      if (!loaded) return;
      const {place, radiusKm} = addressView();
      const wait = flight?.waiting ?? false;
      travel(place, {announce:true, radiusKm, wait});
      if (wait) scheduleOpening();
    },
    goToPlace() {
      navigationStarted = true;
      onExplore();
      inspect(null, false);
      restore(true);
    },
    /** A headline that comes with its place needs no loaded hour and no list. */
    showStory(id: StoryId | Light, keepCamera = false) {
      const point = "place" in id || "entry" in id ? id : findPoint(id);
      if (!point) return false;
      if (keepCamera) {
        onExplore();
        inspect(point, true);
      } else openPoint(point);
      return true;
    },
    /** Whether the map shows this story's place, and so can answer for it. */
    answerStory(id: StoryId) {
      if (!loaded || topicRows !== null || pinned || flight) return false;
      const point = findPoint(id);
      if (point && "entry" in point) lights?.answer(point);
      return !!point;
    },
    highlightStory(id: StoryId | null) {
      if (!pinned) highlight(id ? topicRows === null ? placeOf(findPoint(id)) : topicPoints?.find(id) ?? null : placeOf(preview));
    },
    dismiss(focusMap = true) {
      inspect(null, false);
      if (focusMap) map.getCanvas().focus({preventScroll:true});
    },
    zoomBy(delta: number) { nudge(() => map.setZoom(map.getZoom() + delta)); },
    setEntries(next: readonly CoverageEntry[], selectedLanguage: number | null) {
    if (topicRows?.length && (next !== entries || selectedLanguage !== language)) setTopicRows(empty);
    if (preview) {
      const retained = "place" in preview || next.includes(preview.entry) ? preview : findStoryPoint(next, storyId(preview));
      if (!retained || selectedLanguage !== null && ("place" in retained ? retained.lang : retained.entry.data.points.lang[retained.row]) !== selectedLanguage) inspect(null, false);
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
    window.clearTimeout(openingTimer);
    map.getCanvas().removeEventListener("pointerdown", takeOver);
    window.removeEventListener("pagehide", flushCamera);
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
