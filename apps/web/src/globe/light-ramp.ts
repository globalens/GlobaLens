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

/** How crowded a window is, from 0 for a hundred places or fewer to 1 for ten thousand. */
export const crowding = (places: number) => Math.max(0, Math.min(1, Math.log10(Math.max(1, places)) / 2 - 1));

/**
 * The light of a level. `scale` is the zoom at which the equator would be as large as the ground on
 * screen. From far away in a crowded window a single report is a faint speck, so that a thousand of
 * them in Western Europe still leave its capitals standing out. Closer in, or in a window with few
 * places, each one is a clear dot.
 */
export function lightAt(level: number, scale: number, crowd: number): Light {
  const near = Math.max(1 - crowd, Math.min(1, (scale - 1.2) / 4.3));
  const [from, to, t] = level < MIDDLE ? [0, 1, level / MIDDLE] as const : [1, 2, (level - MIDDLE) / (1 - MIDDLE)] as const;
  const channel = (i: number) => mix(stops[from]?.[i] ?? 0, stops[to]?.[i] ?? 0, t);
  return {
    color: [channel(0), channel(1), channel(2)],
    alpha: mix(mix(0.16, 0.85, near), 1, level ** mix(1.1, 0.8, near)),
    core: mix(mix(0.55, 1.5, near), mix(2.8, 5.4, near), level ** 1.6),
    halo: mix(1.5, mix(20, 38, near), level ** 1.7),
    glow: 0.66 * level ** 1.3,
  };
}

export function lightRamp(scale: number, crowd: number): Float32Array {
  const ramp = new Float32Array(LIGHT_STEPS * LIGHT_STRIDE);
  for (let step = 0; step < LIGHT_STEPS; step++) {
    const {color, alpha, core, halo, glow} = lightAt(step / (LIGHT_STEPS - 1), scale, crowd);
    ramp.set([...color, alpha, core, halo, glow, 0], step * LIGHT_STRIDE);
  }
  return ramp;
}
