// The free preview stores each map as static files of one size, which are free to read (ADR-0037).
// A live site reads byte ranges of the whole file instead, as PMTiles does by itself.
import { PINS, pinnedUrls, type PinnedFile } from "@globalens/basemap";
import { PMTiles, type Protocol, type RangeResponse, type Source } from "pmtiles";
import { PART_BYTES, partPath } from "../../free-preview/parts";
import { SAVED_DAY } from "../data/hosts";

export class MapParts implements Source {
  readonly #url: string;
  readonly #pin: PinnedFile;
  constructor(url: string, pin: PinnedFile) {
    this.#url = url;
    this.#pin = pin;
  }

  getKey() { return this.#url; }

  async getBytes(offset: number, length: number, signal?: AbortSignal): Promise<RangeResponse> {
    const end = Math.min(offset + length, this.#pin.bytes);
    const first = Math.floor(offset / PART_BYTES);
    const data = new Uint8Array(end - offset);
    await Promise.all(Array.from({length:Math.ceil(end / PART_BYTES) - first}, async (_, i) => {
      const start = (first + i) * PART_BYTES;
      // The browser keeps a part for good, so the next tile in it needs no other download.
      const response = await fetch(new URL(partPath(this.#pin, first + i), this.#url), {credentials:"omit", redirect:"error", ...(signal && {signal})});
      const part = new Uint8Array(await response.arrayBuffer());
      if (!response.ok || part.length !== Math.min(PART_BYTES, this.#pin.bytes - start)) throw new Error("Missing part of a map");
      data.set(part.subarray(Math.max(0, offset - start), end - start), Math.max(0, start - offset));
    }));
    return {data:data.buffer};
  }
}

/** On a saved day, both maps at `base` come from their parts. On a live site this does nothing. */
export function readMapsFromParts(protocol: Protocol, base: string, savedDay: string | null = SAVED_DAY) {
  if (savedDay === null) return;
  const {basemapUrl, geoUrl} = pinnedUrls(base);
  for (const [url, pin] of [[basemapUrl, PINS.basemap], [geoUrl, PINS.geo]] as const) {
    if (!protocol.get(url)) protocol.add(new PMTiles(new MapParts(url, pin)));
  }
}
