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

/** Leave and arrive gently, without overshoot. */
export const easeFlight = (t: number) => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;

/** Answer a key or a button at once, then come to rest. */
export const easeNudge = (t: number) => 1 - (1 - t) ** 3;
