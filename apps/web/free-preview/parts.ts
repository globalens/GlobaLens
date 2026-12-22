// How the two map files are cut up for the free preview (ADR-0037). Cloudflare's static hosting
// takes files up to 25 MiB and answers a byte range with the whole file, so assemble.ts stores a
// map as parts and worker.ts puts the bytes a reader asks for back together.
import type { PinnedFile } from "../../../packages/basemap/src/pins.ts";

/** Small enough that a tile costs one or two reads, large enough to keep the file count low. */
export const PART_BYTES = 512 * 1024;

/** No tile or directory of the pinned maps comes near this; a larger request is not the reader's. */
export const MAX_RANGE_BYTES = 4 * 1024 * 1024;

export const partCount = (bytes: number): number => Math.ceil(bytes / PART_BYTES);

/** The stored path of one part, under the site's root. */
export function partPath(pin: Pick<PinnedFile, "key">, part: number): string {
  return `/data/${pin.key}.parts/${String(part).padStart(4, "0")}.bin`;
}
