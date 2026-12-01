import { FIRST_PAINT_IMG_ID, firstPaintScript, GLOBE_BASE } from "../../src/globe/first-paint.ts";

/** The parser can request the selected SVG before the page's blocking stylesheets arrive. */
export function earlyGlobeScript(html: string): string {
  return html.includes(`id="${FIRST_PAINT_IMG_ID}"`) ? firstPaintScript(GLOBE_BASE, "preload") : "";
}
