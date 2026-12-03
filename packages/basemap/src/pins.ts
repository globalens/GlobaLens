// The two files the site reads, pinned by content (design note Q23).
//
// pins.json names each file by the first 32 hex digits of its SHA-256 (the rule of task 11's
// data plane), so a name never points at different bytes and the file can be cached forever.
// There is no mutable pointer: a new basemap is a pull request that changes pins.json, and
// merging it is the approval. build/pin.ts writes that change from a build's manifest; the
// package README says how the bot pull request will run once the files are published to R2.
import pins from "../pins.json" with { type: "json" };

export interface PinnedFile {
  /** The object key under the data plane's base: `basemap/<hash>.pmtiles` or `geo/<hash>.pmtiles`. */
  key: string;
  sha256: string;
  bytes: number;
  minzoom: number;
  maxzoom: number;
}

export interface Pins {
  basemap: PinnedFile & { source: { protomaps: string; schema: string } };
  geo: PinnedFile & { source: { naturalEarth: string } };
}

export const PINS: Pins = pins;

/** A key under the data-plane base the page chose from its hostname (design note Q22). */
export function fileUrl(base: string, key: string): string {
  if (!base.endsWith("/")) throw new Error(`a data-plane base ends with a slash: ${base}`);
  if (!/^[a-z]+\/[0-9a-z][0-9a-z.]*$/.test(key)) throw new Error(`not an object key: ${key}`);
  return new URL(key, base).href;
}

/** Where the two pinned files are under one data-plane base. */
export function pinnedUrls(base: string): { basemapUrl: string; geoUrl: string } {
  return { basemapUrl: fileUrl(base, PINS.basemap.key), geoUrl: fileUrl(base, PINS.geo.key) };
}
