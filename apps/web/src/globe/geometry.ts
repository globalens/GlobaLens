// Where the globe sits, shared by the SVG first paint (CSS in stage.module.css) and, from task 13,
// the WebGL camera: the two must line up for the crossfade.
//
// The cold start is the Lens's widest aperture (3,000 km) with its ring at a fixed screen size, so
// the globe's radius is ring / sin(3000 km / 6371 km): 353 px on a desktop (ring 160 px, frame 1)
// and 229 px on a phone (ring 104 px, frame 3), centred in the area the panel or drawer leaves.

export const EARTH_RADIUS_KM = 6371;
export const MIN_APERTURE_KM = 1;
export const MAX_APERTURE_KM = 3000;
/** A radius as people read it: two figures from 100 km up. Counting and shared links keep the exact one. */
export function readableKm(km: number): string {
  const step = km < 100 ? 1 : km < 1000 ? 10 : 100;
  return (Math.round(km / step) * step).toLocaleString("en-US");
}
/** A place search covers the same metropolitan area on every screen. */
export const SEARCH_RADIUS_KM = 150;

/** The ring's radius in CSS pixels (design frames 1 and 3). */
export const RING_PX = { desktop: 160, phone: 104 } as const;

/** sin(3000 / 6371), the ratio stage.module.css divides the ring by. */
export const RING_TO_RADIUS = Math.sin(MAX_APERTURE_KM / EARTH_RADIUS_KM);

export function globeRadiusPx(ringPx: number): number {
  return ringPx / RING_TO_RADIUS;
}

/** The first-paint SVG is 2160 units square around a 1000-unit globe (scripts/gen-globes.ts). */
export const GLOBE_IMAGE_SCALE = 2.16;

const TILE_PX = 512;

/**
 * The map zoom whose globe has an outline of `limbPx`. The placeholder is a flat drawing, while
 * the map looks from a finite distance (`focalPx`, in CSS pixels) and sees a little less than half
 * the planet. MapLibre also scales its zoom by the latitude at the centre.
 */
export function zoomForLimb(limbPx: number, focalPx: number, latitude: number): number {
  const sphere = limbPx * (limbPx + Math.hypot(limbPx, focalPx)) / focalPx;
  return Math.log2(sphere * 2 * Math.PI * Math.cos(latitude * Math.PI / 180) / TILE_PX);
}

/** The outline, in CSS pixels, of the globe at a map zoom: zoomForLimb the other way round. */
export function limbForZoom(zoom: number, focalPx: number, latitude: number): number {
  const sphere = 2 ** zoom * TILE_PX / (2 * Math.PI * Math.cos(latitude * Math.PI / 180));
  return sphere * Math.sqrt(focalPx / (focalPx + 2 * sphere));
}

/** Phones and tablets held sideways are wide, so a width query alone gives them a desktop's work. */
export const COMPACT_QUERY = "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";
