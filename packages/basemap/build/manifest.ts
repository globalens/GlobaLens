// Name the two built files by their content, and describe them in a manifest (P1 task 18).
//
//   node build/manifest.ts --work DIR --out DIR --manifest FILE \
//                          --protomaps protomaps.json --sources sources.json
//
// Reads DIR/basemap.pmtiles and DIR/geo.pmtiles, checks that each is a PMTiles v3 archive of
// vector tiles covering zoom 0 to 6, copies it to OUT/<folder>/<hash>.pmtiles, and writes the
// manifest. build/pin.ts turns a manifest into pins.json. The manifest carries no time or
// machine, so two builds of the same inputs write the same manifest.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

/** Hex digits of the SHA-256 in a key: task 11's rule for content-keyed objects. */
export const KEY_HEX = 32;
export const ZOOMS = { min: 0, max: 6 } as const;

export type Folder = "basemap" | "geo";

export interface Header {
  minZoom: number;
  maxZoom: number;
  tileType: "mvt";
  tileCompression: string;
  addressedTiles: number;
  tileEntries: number;
  tileContents: number;
}

export interface ManifestEntry<Source> {
  key: string;
  sha256: string;
  bytes: number;
  minzoom: number;
  maxzoom: number;
  source: Source;
  tiles: { addressed: number; entries: number; contents: number };
}

export interface Manifest {
  v: 1;
  basemap: ManifestEntry<{ protomaps: string; schema: string }>;
  geo: ManifestEntry<{ naturalEarth: string }>;
}

const COMPRESSIONS = ["unknown", "none", "gzip", "brotli", "zstd"];
const TILE_TYPES = ["unknown", "mvt", "png", "jpeg", "webp", "avif"];

/** The fields the build checks in a PMTiles v3 header: 127 bytes at the start of the archive. */
export function readHeader(bytes: Uint8Array): Header {
  if (bytes.length < 127) throw new Error("too short to be a PMTiles archive");
  if (new TextDecoder().decode(bytes.subarray(0, 7)) !== "PMTiles") throw new Error("not a PMTiles archive");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint8(7) !== 3) throw new Error("not PMTiles version 3");
  if (TILE_TYPES[view.getUint8(99)] !== "mvt") throw new Error("not an archive of vector tiles (MVT)");
  return {
    minZoom: view.getUint8(100),
    maxZoom: view.getUint8(101),
    tileType: "mvt",
    tileCompression: COMPRESSIONS[view.getUint8(98)] ?? "unknown",
    addressedTiles: Number(view.getBigUint64(72, true)),
    tileEntries: Number(view.getBigUint64(80, true)),
    tileContents: Number(view.getBigUint64(88, true)),
  };
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function contentKey(folder: Folder, bytes: Uint8Array): string {
  return `${folder}/${sha256(bytes).slice(0, KEY_HEX)}.pmtiles`;
}

export function describeFile<Source>(folder: Folder, bytes: Uint8Array, source: Source): ManifestEntry<Source> {
  const header = readHeader(bytes);
  if (header.minZoom !== ZOOMS.min || header.maxZoom !== ZOOMS.max) {
    throw new Error(`${folder} covers zoom ${header.minZoom} to ${header.maxZoom}, not zoom ${ZOOMS.min} to ${ZOOMS.max}`);
  }
  return {
    key: contentKey(folder, bytes),
    sha256: sha256(bytes),
    bytes: bytes.length,
    minzoom: header.minZoom,
    maxzoom: header.maxZoom,
    source,
    tiles: { addressed: header.addressedTiles, entries: header.tileEntries, contents: header.tileContents },
  };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      work: { type: "string" },
      out: { type: "string" },
      manifest: { type: "string" },
      protomaps: { type: "string" },
      sources: { type: "string" },
    },
  });
  const { work, out } = values;
  if (work === undefined || out === undefined || values.manifest === undefined || values.protomaps === undefined || values.sources === undefined) {
    throw new Error("--work, --out, --manifest, --protomaps and --sources are required");
  }
  const build = JSON.parse(readFileSync(values.protomaps, "utf8")) as { key: string; version: string };
  const sources = JSON.parse(readFileSync(values.sources, "utf8")) as { naturalEarth: { version: string } };
  const manifest: Manifest = {
    v: 1,
    basemap: describeFile("basemap", readFileSync(join(work, "basemap.pmtiles")), {
      protomaps: build.key,
      schema: build.version,
    }),
    geo: describeFile("geo", readFileSync(join(work, "geo.pmtiles")), { naturalEarth: sources.naturalEarth.version }),
  };
  for (const [name, entry] of [["basemap", manifest.basemap], ["geo", manifest.geo]] as const) {
    const target = join(out, entry.key);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(work, `${name}.pmtiles`), target);
    const mib = (entry.bytes / 2 ** 20).toFixed(1);
    process.stdout.write(`${entry.key}  ${entry.bytes} bytes (${mib} MiB), ${entry.tiles.addressed} tiles\n`);
  }
  mkdirSync(dirname(values.manifest), { recursive: true });
  writeFileSync(values.manifest, `${JSON.stringify(manifest, null, 2)}\n`);
}

if (import.meta.main) main();
