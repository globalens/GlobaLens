// How the camera travels. Every move takes 0.8 to 2.4 seconds, longer the farther it goes
// (plan §4). These are plain numbers so the rules can be tested without a map.

export const SHORTEST_FLIGHT_MS = 800;
export const LONGEST_FLIGHT_MS = 2400;

export interface Waypoint { longitude: number; latitude: number; zoom: number }

const radians = Math.PI / 180;

/** The angle between two places as seen from the centre of the Earth, in radians. */
export function angleBetween(a: Waypoint, b: Waypoint): number {
  const half = Math.sin((b.latitude - a.latitude) * radians / 2) ** 2 +
    Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin((b.longitude - a.longitude) * radians / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(half)));
}

/**
 * A turn halfway around the world, or a change of eight zoom levels, takes the longest time.
 * The square root keeps short hops readable without making a neighbouring country feel slow.
 */
export function flightDuration(from: Waypoint, to: Waypoint): number {
  const distance = Math.min(1, Math.hypot(angleBetween(from, to) / Math.PI, (to.zoom - from.zoom) / 8));
  return Math.round(SHORTEST_FLIGHT_MS + (LONGEST_FLIGHT_MS - SHORTEST_FLIGHT_MS) * Math.sqrt(distance));
}

/** How large the globe is drawn at a zoom. MapLibre scales its zoom by the latitude at the centre. */
const globeSize = ({zoom, latitude}: Pick<Waypoint, "zoom" | "latitude">) => 2 ** zoom / Math.cos(latitude * radians);

/** MapLibre's own flight curve, for a rise with room above it. */
const FULL_CURVE = 1.42;

/**
 * How far a flight may rise, as the `curve` of MapLibre's flyTo, so that the globe never looks
 * smaller than at `floor`. Its `minZoom` option is only a target: with both ends at that zoom the
 * path still shrinks the globe by almost a third. This is the same path (van Wijk and Nuij, 2003)
 * solved for its highest point. Zero means that there is no room to rise. `span` is the longer
 * side of the map in pixels.
 */
export function flightCurve(from: Waypoint, to: Waypoint, floor: Pick<Waypoint, "zoom" | "latitude">, span: number): number {
  const start = globeSize(from);
  const landing = span * start / globeSize(to);
  const widest = Math.max(span, landing, span * start / globeSize(floor));
  const path = angleBetween(from, to) * 512 * start / (2 * Math.PI);
  if (path < 1) return 0;
  const room = Math.sqrt(widest ** 2 - span ** 2) + Math.sqrt(widest ** 2 - landing ** 2);
  const curve = Math.min(FULL_CURVE, Math.sqrt(room / path));
  return curve < 0.1 ? 0 : curve;
}

/** Leave and arrive gently, without overshoot. */
export const easeFlight = (t: number) => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;

/** Answer a key or a button at once, then come to rest. */
export const easeNudge = (t: number) => 1 - (1 - t) ** 3;
