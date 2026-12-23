// Where the free preview keeps the map files and the day's files (ADR-0037). Reading a static file is
// free and unlimited; an answer of worker.ts counts against 100,000 a day. So the page asks for whole
// static files, and only for a piece of a long headline file does it ask the Worker.
//
// Cloudflare's static hosting takes files up to 25 MiB and answers a byte range with the whole file,
// so assemble.ts stores a map as parts. It also redirects a path with a bare `=` to its encoded form,
// and the reader refuses redirects, so the day's files lie in a folder without one.
import type { PinnedFile } from "../../../packages/basemap/src/pins.ts";

/** Large enough that a tile and its neighbours come together, small enough to leave little unused. */
export const PART_BYTES = 32 * 1024;

/** No tile or directory of the pinned maps comes near this; a larger request is not the reader's. The
 *  Worker may read 50 static files for one answer, and this takes 33 of them. */
export const MAX_RANGE_BYTES = 1024 * 1024;

export const partCount = (bytes: number): number => Math.ceil(bytes / PART_BYTES);

/** The address of one part of a map. Browsers keep a part for a year, so it names the size too. */
export function partPath(pin: Pick<PinnedFile, "key">, part: number): string {
  return `/data/parts/${PART_BYTES}/${pin.key}/${String(part).padStart(4, "0")}.bin`;
}

/** The static address of a file that the day's manifests name: `live/dt=<day>/…` lies in `day/<day>/…`. */
export const storedPath = (path: string): string => path.replace(/(^|\/)live\/dt=(\d{4}-\d{2}-\d{2})\//, "$1day/$2/");
