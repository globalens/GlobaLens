// What the Lens ring covers on MapLibre's current projection, and how to place the camera for a
// wanted radius. Nothing here animates or publishes; interactive-map.ts decides when to look.
import type { Map as LibreMap } from "maplibre-gl";
import { GLOBE_IMAGE_SCALE, MAX_APERTURE_KM, limbForZoom, MIN_APERTURE_KM, zoomForLimb } from "./geometry";

export interface CameraSample {
  longitude: number;
  latitude: number;
  radiusKm: number;
  zoom: number;
}

export function createCamera(map: LibreMap, {container, ring, placeholder}: {
  container: HTMLElement; ring: HTMLElement; placeholder: HTMLElement | null;
}) {
  const stage = container.parentElement;
  // MapLibre's default field of view at the full page height. The canvas is shorter.
  const halfFovTangent = Math.tan(map.getVerticalFieldOfView() * Math.PI / 360);

  function ringPixels() {
    // The ring and map share a center. MapLibre rounds the canvas size to whole CSS pixels.
    return {cx: container.clientWidth / 2, cy: container.clientHeight / 2, radius: ring.getBoundingClientRect().width / 2};
  }

  function sample(): CameraSample {
    const {cx, cy, radius} = ringPixels();
    const center = map.unproject([cx, cy]).wrap();
    const edge = map.unproject([cx + radius, cy]);
    return {longitude: center.lng, latitude: center.lat, radiusKm: center.distanceTo(edge) / 1000, zoom: map.getZoom()};
  }

  // Solve against MapLibre's current projection. Camera latitude and the globe-to-flat
  // transition affect what a CSS pixel covers. Re-sample after each bounded correction.
  function fitAperture(targetKm: number, toleranceKm = Math.min(0.2, targetKm * 0.01)) {
    for (let i = 0; i < 12; i++) {
      const {radiusKm, zoom} = sample();
      if (!(radiusKm > 0) || Math.abs(radiusKm - targetKm) < toleranceKm) break;
      map.setZoom(zoom + Math.max(-2, Math.min(2, Math.log2(radiusKm / targetKm))));
      if (map.getZoom() === zoom) break;
    }
  }

  return {
    ringPixels, sample, fitAperture,
    /** Keep the focal length of a full-height canvas after clipping the canvas to the map's pane. */
    alignFieldOfView() {
      const fullHeight = stage?.clientHeight ?? 0;
      if (fullHeight === 0 || container.clientHeight === 0) return;
      map.setVerticalFieldOfView(Math.atan(halfFovTangent * container.clientHeight / fullHeight) * 360 / Math.PI);
    },
    /** Keep the ring between the narrowest and widest Lens. */
    clampAperture() {
      const {radiusKm} = sample();
      if (radiusKm > MAX_APERTURE_KM + 0.2) fitAperture(MAX_APERTURE_KM);
      if (radiusKm < MIN_APERTURE_KM - 0.02) fitAperture(MIN_APERTURE_KM);
    },
    /** The zoom that draws the globe exactly as large as the placeholder it replaces. */
    placeholderZoom(latitude: number) {
      const limb = (placeholder?.getBoundingClientRect().width ?? 0) / GLOBE_IMAGE_SCALE;
      const focal = (stage?.clientHeight ?? 0) / (2 * halfFovTangent);
      return limb > 0 && focal > 0 ? zoomForLimb(limb, focal, latitude) : 2;
    },
    /** How large the globe's outline is drawn now. */
    limb() {
      const focal = (stage?.clientHeight ?? 0) / (2 * halfFovTangent);
      return focal > 0 ? limbForZoom(map.getZoom(), focal, map.getCenter().lat) : 0;
    },
    /** MapLibre answers a point in empty space with the nearest horizon. Project it back to tell. */
    onGlobe(point: [number, number]) {
      const surface = map.project(map.unproject(point));
      return Math.hypot(surface.x - point[0], surface.y - point[1]) <= 1;
    },
  };
}
