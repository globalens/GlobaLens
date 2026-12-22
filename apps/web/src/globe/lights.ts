// The news lights: one per place, as bright as its share of the window's reports.
import type { LensCap } from "@globalens/lens/cap";
import type { Map as LibreMap } from "maplibre-gl";
import { vectorsFor, type CoverageEntry } from "./coverage";
import { createLightLayer, FLOATS_PER_PLACE, groundScale } from "./light-layer";
import { crowding, lightAt, lightLevel } from "./light-ramp";
import { coordinatesAt } from "./news-point";
import { swell } from "./settle-moment";
import { totalPlaces, type PlaceTotals } from "./place-totals";
import type { StoryPoint } from "./story-point";

const LAYER = "city-lights";
/** One published window dissolves into the next. A place in both goes straight from one level to the other. */
export const CROSSFADE_MS = 650;
const PRESENCE = 6;

/** The buffer for a change from what is on screen now, `t` of the way through the last change, to `totals`. */
export function lightBuffer(shown: Float32Array, shownKeys: Float64Array, t: number, totals: PlaceTotals) {
  const before = new Map<number, number>();
  shownKeys.forEach((key, place) => {
    const at = place * FLOATS_PER_PLACE;
    // A place that has finished fading out is gone.
    if (t < 1 || (shown[at + PRESENCE + 2] as number) > 0) before.set(key, at);
  });
  const levelAt = (at: number) => (shown[at + 5] as number) + ((shown[at + 7] as number) - (shown[at + 5] as number)) * t;
  const presenceAt = (at: number) => (shown[at + PRESENCE] as number) + ((shown[at + PRESENCE + 2] as number) - (shown[at + PRESENCE] as number)) * t;
  const buffer: number[] = [], keys: number[] = [];
  totals.keys.forEach((key, place) => {
    const x = totals.vectors[3 * place] as number, y = totals.vectors[3 * place + 1] as number, z = totals.vectors[3 * place + 2] as number;
    const level = lightLevel(totals.reports[place] as number, totals.most);
    const at = before.get(key);
    before.delete(key);
    keys.push(key);
    // Web Mercator from 0 to 1. Its ends are at 85° of latitude, where the flat map stops too.
    buffer.push(Math.atan2(y, x) / (2 * Math.PI) + 0.5, 0.5 - Math.atanh(Math.max(-0.99627, Math.min(0.99627, z))) / (2 * Math.PI),
      x, y, z, at === undefined ? level : levelAt(at), at === undefined ? 0 : presenceAt(at), level, 1);
  });
  for (const [key, at] of before) {
    keys.push(key);
    const level = levelAt(at);
    buffer.push(...shown.subarray(at, at + 5), level, presenceAt(at), level, 0);
  }
  return {buffer:Float32Array.from(buffer), keys:Float64Array.from(keys)};
}

export function createLights(map: LibreMap, still: () => boolean = () => false) {
  let entries: readonly CoverageEntry[] | undefined;
  let language: number | null = null;
  let totals: PlaceTotals | null = null;
  let buffer = new Float32Array(), keys = new Float64Array();
  let waiting: Float32Array | null = null;
  let since = -Infinity;
  let crowd = {from:0, to:0};
  let cap: [number, number, number, number] = [0, 0, 0, 0];
  let answering = [0, 0, 0] as [number, number, number];
  let answeredAt = -Infinity;
  const progress = () => {
    const t = Math.min(1, Math.max(0, (performance.now() - since) / CROSSFADE_MS));
    return t * t * (3 - 2 * t);
  };
  const crowdNow = () => crowd.from + (crowd.to - crowd.from) * progress();
  map.addLayer(createLightLayer(LAYER, map, {
    upload() { const next = waiting; waiting = null; return next; },
    cap: () => cap,
    crowd: crowdNow,
    answer: () => [...answering, swell(performance.now() - answeredAt)],
    progress,
  }), "graticule");

  return {
    draw(next: readonly CoverageEntry[], lens: LensCap, selected: number | null) {
      cap = [...lens.center, lens.chordSquared];
      if (next !== entries || selected !== language) {
        const before = progress(), crowded = crowdNow(), first = keys.length === 0;
        entries = next;
        language = selected;
        totals = totalPlaces(next, selected);
        ({buffer, keys} = lightBuffer(buffer, keys, before, totals));
        waiting = buffer;
        const target = crowding(totals.keys.length);
        crowd = {from:first ? target : crowded, to:target};
        since = still() ? -Infinity : performance.now();
      }
      map.triggerRepaint();
    },
    /** Let the light of a report's place swell once. */
    answer({entry, row}: StoryPoint) {
      const [x = 0, y = 0, z = 0] = vectorsFor(entry).subarray(3 * row, 3 * row + 3);
      answering = [x, y, z];
      // The first frame must already be above zero, or the layer would not ask for the next one.
      answeredAt = performance.now() - 8;
      map.triggerRepaint();
    },
    /** Whether the next frame will differ from this one, with the globe at rest. */
    changing: () => progress() < 1 || swell(performance.now() - answeredAt) > 0,
    /** A report of the light under the pointer, or of the nearest one within `radius` pixels of its edge. */
    pick(x: number, y: number, radius: number): StoryPoint | null {
      if (!totals?.keys.length || !entries) return null;
      const {lng, lat} = map.unproject([x, y]);
      const scale = groundScale(map.getZoom(), map.getCenter().lat);
      const reach = radius + lightAt(1, scale, crowd.to).core;
      // The ground covered by `reach`, with room for its foreshortening near the edge of the globe.
      const chord = 4 * reach * 2 * Math.PI / (512 * 2 ** scale);
      const across = Math.cos(lat * Math.PI / 180);
      const px = across * Math.cos(lng * Math.PI / 180), py = across * Math.sin(lng * Math.PI / 180), pz = Math.sin(lat * Math.PI / 180);
      let best = -1, nearest = radius;
      for (let place = 0; place < totals.keys.length; place++) {
        const dx = (totals.vectors[3 * place] as number) - px, dy = (totals.vectors[3 * place + 1] as number) - py, dz = (totals.vectors[3 * place + 2] as number) - pz;
        if (dx * dx + dy * dy + dz * dz > chord * chord) continue;
        const {longitude, latitude} = coordinatesAt(totals.vectors, place);
        const at = map.project([longitude + 360 * Math.round((lng - longitude) / 360), latitude]);
        const edge = Math.hypot(at.x - x, at.y - y) - lightAt(lightLevel(totals.reports[place] as number, totals.most), scale, crowd.to).core;
        if (edge < nearest) { nearest = edge; best = place; }
      }
      const entry = entries[totals.entry[best] ?? -1];
      return entry ? {entry, row:totals.row[best] as number} : null;
    },
    destroy() { if (map.getLayer(LAYER)) map.removeLayer(LAYER); },
  };
}
