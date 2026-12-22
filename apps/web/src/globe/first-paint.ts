// The first paint (design note §3.1 and §9 task 12; Q9): an SVG globe facing the visitor's
// longitude, guessed from the browser's time-zone offset. No prompt, no lookup, no server.
//
// The build draws 24 globes, one every 15° of longitude (scripts/gen-globes.ts, d3-geo over
// Natural Earth). An inline script in the page picks one before React loads, so the land paints
// as soon as the HTML and one small SVG have arrived.

import { GLOBE_IMAGE_SCALE } from "./geometry.ts";
import { sharedCenter } from "./shared-center.ts";

/** The longitudes the build draws: 180° W to 165° E, every 15°. */
export const GLOBE_LONGITUDES: readonly number[] = Array.from({ length: 24 }, (_, i) => -180 + i * 15);

/** The latitude every first-paint globe is tilted to: the populated band faces the viewer. */
export const GLOBE_LATITUDE = 20;

/** Where the globes are served from. */
export const GLOBE_BASE = "/globe/";

/** The id of the <img> the inline script fills in. */
export const FIRST_PAINT_IMG_ID = "gl-first-paint";

export function globeFileName(lon: number): string {
  return `${lon < 0 ? "w" : "e"}${String(Math.abs(lon)).padStart(3, "0")}.svg`;
}

/**
 * The globe for a time-zone offset (Date.getTimezoneOffset(): minutes behind UTC). The offset's
 * longitude, rounded to the nearest 15° and wrapped into [-180°, 180°).
 *
 * Self-contained, because the inline script carries its source: no outer names, no helpers.
 */
export function pickGlobe(offsetMinutes: number): { lon: number; name: string } {
  const step = 15;
  const raw = isFinite(offsetMinutes) ? -offsetMinutes / 4 : 0;
  let lon = Math.round(raw / step) * step;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  if (lon === 0) lon = 0; // never -0
  const abs = Math.abs(lon);
  const name = (lon < 0 ? "w" : "e") + (abs < 10 ? "00" : abs < 100 ? "0" : "") + abs;
  return { lon: lon, name: name };
}

interface FirstPaintDocument {
  documentElement: { dataset: Record<string, string | undefined> };
  getElementById(id: string): object | null;
}

/**
 * What the inline script does: point the globe image at the picked file and record the longitude
 * for the globe stage (and, from task 13, the WebGL camera). Self-contained, like pickGlobe.
 */
export function firstPaint(
  doc: FirstPaintDocument,
  offsetMinutes: number,
  base: string,
  pick: (offset: number) => { lon: number; name: string },
  center?: [number, number] | null,
  preload?: (src: string) => void,
): void {
  const globe = pick(center ? -4 * center[0] : offsetMinutes);
  doc.documentElement.dataset["globeLon"] = String(globe.lon);
  const src = base + globe.name + ".svg";
  if (preload) {
    preload(src);
    return;
  }
  const img = doc.getElementById("gl-first-paint") as { src: string } | null;
  if (img) img.src = src;
}

function hintImage(src: string) {
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "image";
  link.fetchPriority = "high";
  link.href = src;
  document.head.append(link);
}

interface PressedDocument {
  documentElement: { dataset: Record<string, string | undefined> };
  addEventListener(type: "click", listener: (event: MouseEvent) => void, capture: boolean): void;
}

/**
 * Keep the last press on the still globe, as a part of the picture's size from its middle, until the
 * live map can answer it. A press on anything else drops it: the reader has moved on. Part of the
 * inline script and self-contained like pickGlobe, because the picture is there before React is.
 */
export function rememberPress(doc: PressedDocument): void {
  doc.addEventListener("click", (event) => {
    const target = event.target as Element;
    const data = doc.documentElement.dataset;
    delete data["globePress"];
    if (target.id !== "gl-first-paint" || target.closest('[data-webgl="ready"]')) return;
    const box = target.getBoundingClientRect();
    data["globePress"] = [(event.clientX - box.left) / box.width - 0.5, (event.clientY - box.top) / box.height - 0.5, data["globeLon"]].join();
  }, true);
}

/** Back and Forward are no press, and leave the view that was pressed. */
export function forgetPress(doc: Pick<PressedDocument, "documentElement">): void {
  delete doc.documentElement.dataset["globePress"];
}

/**
 * The ground that was pressed on the still globe and that no map has answered yet. The picture is an orthographic drawing
 * (scripts/gen-globes.ts), and the map looks from close by, so the same point of the screen is
 * other ground on each. What the reader saw under the pointer counts.
 */
export function pressedGround(doc: Pick<PressedDocument, "documentElement">): { lng: number; lat: number } | null {
  const [x, y, longitude] = (doc.documentElement.dataset["globePress"] ?? "").split(",").map(Number);
  if (x === undefined || y === undefined || longitude === undefined) return null;
  // In radii of the globe: to the east, to the north and towards the reader.
  const east = x * GLOBE_IMAGE_SCALE, north = -y * GLOBE_IMAGE_SCALE;
  const near = Math.sqrt(1 - east ** 2 - north ** 2);
  if (!(near >= 0)) return null; // The space around the globe is not a place.
  const tilt = GLOBE_LATITUDE * Math.PI / 180;
  const lng = longitude + Math.atan2(east, near * Math.cos(tilt) - north * Math.sin(tilt)) * 180 / Math.PI;
  return { lng: ((lng + 540) % 360) - 180, lat: Math.asin(near * Math.sin(tilt) + north * Math.cos(tilt)) * 180 / Math.PI };
}

/** The same ground, once. */
export function takePress(doc: Pick<PressedDocument, "documentElement">): { lng: number; lat: number } | null {
  const ground = pressedGround(doc);
  forgetPress(doc);
  return ground;
}

/** The inline script's source: the functions above, run on the real document and clock. */
export function firstPaintScript(base: string = GLOBE_BASE, mode: "image" | "preload" = "image"): string {
  const hint = mode === "preload" ? `,${hintImage.toString()}` : "";
  return `(${firstPaint.toString()})(document,new Date().getTimezoneOffset(),${JSON.stringify(base)},${pickGlobe.toString()},(${sharedCenter.toString()})(typeof location==="undefined"?null:new URLSearchParams(location.search).get("ll"))${hint})${mode === "image" ? `;(${rememberPress.toString()})(document)` : ""}`;
}
