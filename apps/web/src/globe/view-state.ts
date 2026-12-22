// The shared view can restore geographic aperture independently of the canvas size.
import { sharedCenter } from "./shared-center";
import { LANGS } from "@globalens/ui";
import type { CameraSample } from "./camera";
import { MAX_APERTURE_KM, MIN_APERTURE_KM } from "./geometry";

export const SHORTCUT_TAGS = ["en", "ar", "fr", "es", "ru", "zh", "de", "pt", "hi"] as const;
export const languageIndex = (tag: string | null): number | null => {
  const found = LANGS.findIndex(language => language.tag.toLowerCase() === tag?.toLowerCase());
  return found < 0 ? null : found;
};

function bounded(raw: string | undefined | null, min: number, max: number): number | null {
  if (!raw || !/^-?(?:\d+\.?\d*|\.\d+)$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

export function readView(url: URL) {
  const center = sharedCenter(url.searchParams.get("ll"));
  const radiusKm = center ? bounded(url.searchParams.get("r"), MIN_APERTURE_KM, MAX_APERTURE_KM) : null;
  return {center, radiusKm, zoom: bounded(url.searchParams.get("z"), 0, 16), language: languageIndex(url.searchParams.get("lang"))};
}

export function withCamera(url: URL, camera: Pick<CameraSample,"latitude"|"longitude"|"zoom"> & Partial<Pick<CameraSample,"radiusKm">>) {
  url.searchParams.set("ll", [camera.latitude, camera.longitude].map(n => Number(n.toFixed(5))).join(","));
  url.searchParams.set("z", String(Number(camera.zoom.toFixed(4))));
  if (camera.radiusKm === undefined || !Number.isFinite(camera.radiusKm)) url.searchParams.delete("r");
  else {
    const radiusKm = Math.max(MIN_APERTURE_KM, Math.min(MAX_APERTURE_KM, camera.radiusKm));
    url.searchParams.set("r", String(Number(radiusKm.toFixed(3))));
  }
}

export function withLanguage(url: URL, language: number | null) {
  const tag = language === null ? null : LANGS[language]?.tag;
  if (tag) url.searchParams.set("lang", tag);
  else url.searchParams.delete("lang");
}

// Safari throws after 100 address updates in ten seconds, and a held arrow key moves the camera
// thirty times a second. The first position is saved at once and later ones at most four times a second.
export const CAMERA_SAVE_MS = 250;
let waiting: Parameters<typeof withCamera>[1] | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let savedAt = -Infinity;

export function saveCamera(camera: Parameters<typeof withCamera>[1]) {
  waiting = camera;
  if (timer !== undefined) return;
  const wait = savedAt + CAMERA_SAVE_MS - performance.now();
  if (wait <= 0) flushCamera();
  else timer = setTimeout(flushCamera, wait);
}

/** Write a waiting camera now, before the address is shared or left. */
export function flushCamera() {
  if (waiting) replaceView(() => undefined);
}

/** Back and Forward already changed the address. A camera waiting for the old entry is stale. */
export function dropCamera() {
  clearTimeout(timer);
  timer = undefined;
  waiting = null;
}

export function replaceView(update: (url: URL) => void) {
  const url = new URL(location.href);
  if (waiting) {
    withCamera(url, waiting);
    savedAt = performance.now();
    dropCamera();
  }
  update(url);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}
