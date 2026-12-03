// Turn a build's manifest into pins.json (P1 task 18; design note Q23).
//
//   node build/pin.ts .data/cdn/manifest.json [packages/basemap/pins.json]
//
// Prints "changed" after rewriting pins.json, or "unchanged" when the build gave the files it
// already names. The bot pull request runs this after publishing the files (see the package's
// README); until then a person runs it after a local build.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { KEY_HEX, ZOOMS, type Manifest, type ManifestEntry } from "./manifest.ts";

type Pinned<Source> = Omit<ManifestEntry<Source>, "tiles">;

export interface PinsFile {
  $comment?: string;
  basemap?: Pinned<Manifest["basemap"]["source"]>;
  geo?: Pinned<Manifest["geo"]["source"]>;
}

function pinned<Source>(folder: string, entry: ManifestEntry<Source>): Pinned<Source> {
  if (entry.key !== `${folder}/${entry.sha256.slice(0, KEY_HEX)}.pmtiles` || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
    throw new Error(`${folder}: the key does not match the SHA-256`);
  }
  if (entry.minzoom !== ZOOMS.min || entry.maxzoom !== ZOOMS.max) throw new Error(`${folder}: zoom 0 to 6 expected`);
  return {
    key: entry.key,
    sha256: entry.sha256,
    bytes: entry.bytes,
    minzoom: entry.minzoom,
    maxzoom: entry.maxzoom,
    source: entry.source,
  };
}

export function applyManifest<P extends PinsFile>(current: P, manifest: Manifest): { pins: P & Required<Omit<PinsFile, "$comment">>; changed: boolean } {
  const pins = { ...current, basemap: pinned("basemap", manifest.basemap), geo: pinned("geo", manifest.geo) };
  return { pins, changed: serialize(pins) !== serialize(current) };
}

/** pins.json as it is written: the comment, then basemap, then geo; two-space JSON; a final newline. */
export function serialize(pins: PinsFile): string {
  const ordered = { $comment: pins.$comment, basemap: pins.basemap, geo: pins.geo };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

function main(): void {
  const [manifestPath, pinsPath = fileURLToPath(new URL("../pins.json", import.meta.url))] = process.argv.slice(2);
  if (manifestPath === undefined) throw new Error("usage: node build/pin.ts MANIFEST [PINS]");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  const current = JSON.parse(readFileSync(pinsPath, "utf8")) as PinsFile;
  const { pins, changed } = applyManifest(current, manifest);
  if (changed) writeFileSync(pinsPath, serialize(pins));
  process.stdout.write(changed ? "changed\n" : "unchanged\n");
}

if (import.meta.main) main();
