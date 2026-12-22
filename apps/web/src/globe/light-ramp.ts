// How coverage becomes light (ADR-0041). The shader, the map key and the tests read this one ramp,
// so a place with more reports is never drawn smaller or dimmer than one with fewer.
export interface Light {
  /** Red, green and blue from 0 to 1. */
  color: readonly [number, number, number];
  /** Opacity of the disc. */
  alpha: number;
  /** Radius of the disc in CSS pixels. */
  core: number;
  /** Radius of the halo in CSS pixels. */
  halo: number;
  /** Opacity of the halo at its centre. */
  glow: number;
}

/** The plan's attention ramp (§4): --color-att-1, --color-att-2 and --color-att-3 in packages/ui. */
export const ATTENTION = ["#8a6a3e", "#f9be78", "#fff1dc"] as const;
const stops = ATTENTION.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
const MIDDLE = 0.55;

/** A window of only a few reports keeps its places small, rather than calling the largest one a capital. */
const QUIET_WINDOW = 30;
export const LIGHT_STEPS = 16;
/** Floats per step: colour and alpha, then core, halo, glow and one spare. */
export const LIGHT_STRIDE = 8;

const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/** A place's share of the brightest one on a log scale, from 0 to 1. */
export function lightLevel(reports: number, most: number): number {
  return Math.min(1, Math.log1p(Math.max(0, reports)) / Math.log1p(Math.max(most, QUIET_WINDOW)));
}

/** Pixels from a place to the next one: below the first there is no room for a clear dot, from the second there is. */
const TIGHT = 2, ROOMY = 7;
/** Radius of the globe in pixels, at the zoom at which the equator would be as large as the ground on screen. */
export const globePixels = (scale: number) => 512 * 2 ** scale / (2 * Math.PI);
/** How clear a place may be, from 0 to 1. `room` is its distance to the next place in radians (place-room.ts). */
export const clarity = (room: number, scale: number) => Math.max(0, Math.min(1, (room * globePixels(scale) - TIGHT) / (ROOMY - TIGHT)));

/** A lonely place starts this far up the colours, so one report still shows on the dark map. */
const LONELY = 0.42;

/** The light of a level where places crowd each other, and where each has room. */
function ends(level: number): [crowded: Light, clear: Light] {
  const color = (at: number) => {
    const [from, to, t] = at < MIDDLE ? [0, 1, at / MIDDLE] as const : [1, 2, (at - MIDDLE) / (1 - MIDDLE)] as const;
    const channel = (i: number) => mix(stops[from]?.[i] ?? 0, stops[to]?.[i] ?? 0, t);
    return [channel(0), channel(1), channel(2)] as const;
  };
  const glow = 0.66 * level ** 1.3;
  return [
    {color:color(level), alpha:mix(0.16, 1, level ** 1.1), core:mix(0.55, 2.8, level ** 1.6), halo:mix(1.5, 20, level ** 1.7), glow},
    {color:color(mix(LONELY, 1, level)), alpha:mix(0.92, 1, level), core:mix(1.5, 5.4, level ** 1.6), halo:mix(1.5, 38, level ** 1.7), glow},
  ];
}

/**
 * The light of a level. Where thousands of places touch, a single report is a faint speck, so that
 * the capitals of Western Europe still stand out. A place with room around it is a clear dot, even
 * with one report. The two are mixed by how clear the place may be, never by its reports.
 * A place becomes visible sooner than it grows, so a loose group shows as separate dots.
 */
export function lightAt(level: number, clear: number): Light {
  const [a, b] = ends(level);
  const seen = Math.sqrt(clear);
  return {
    color:[mix(a.color[0], b.color[0], seen), mix(a.color[1], b.color[1], seen), mix(a.color[2], b.color[2], seen)],
    alpha:mix(a.alpha, b.alpha, seen), core:mix(a.core, b.core, clear), halo:mix(a.halo, b.halo, clear), glow:mix(a.glow, b.glow, clear),
  };
}

/** Both ends of the ramp, for the shader to mix: first the crowded one, then the clear one. */
export function lightRamp(): Float32Array {
  const ramp = new Float32Array(2 * LIGHT_STEPS * LIGHT_STRIDE);
  for (let step = 0; step < LIGHT_STEPS; step++) ends(step / (LIGHT_STEPS - 1)).forEach(({color, alpha, core, halo, glow}, end) => {
    ramp.set([...color, alpha, core, halo, glow, 0], (end * LIGHT_STEPS + step) * LIGHT_STRIDE);
  });
  return ramp;
}
export const CLARITY_PIXELS = [TIGHT, ROOMY] as const;
