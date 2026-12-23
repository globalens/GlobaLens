// Put the built site and one saved day together as the free preview's static files (ADR-0037).
//
//   node free-preview/assemble.ts --edition DIR
//   node free-preview/assemble.ts --sample
//
// DIR is the unpacked bundle of apps/jobs/reader/edition.py. --sample takes the invented day of the
// browser tests and no map, for a pull request's preview. The result is free-preview/dist.
// Nothing is copied that the reader does not ask for, and a wrong day or map stops it.
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { PINS, type PinnedFile } from "../../../packages/basemap/src/pins.ts";
import { walk } from "../scripts/lib/files.ts";
import { checkHeadersFile } from "../scripts/lib/headers.ts";
import { readSiteConfig } from "../scripts/lib/site.ts";
import { PART_BYTES, partCount, partPath, storedPath } from "./parts.ts";
import { newestDay, writeSample } from "./sample.ts";

/** Workers Static Assets, Free plan (developers.cloudflare.com/workers/platform/limits, 2026-12-21). */
export const MAX_FILES = 20_000;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

const HASH = "[a-f0-9]{32}";
const DATA_FILE = new RegExp(
  `^(?:now\\.json|live/dt=\\d{4}-\\d{2}-\\d{2}/(?:shards|titles|hour|manifest)/${HASH}\\.(?:arrow|json)|reader-search/v3/${HASH}/(?:now|places|rows-\\d+|terms-\\d+)\\.json)$`,
);

/** The site's headers, plus the preview's: out of search engines, and hashed data kept for good. */
export function previewHeaders(site: string): string {
  const everywhere = /^\/\*\n/m;
  if (!everywhere.test(site)) throw new Error("_headers has no rule for every path");
  const keep = "  Cache-Control: public, max-age=31536000, immutable";
  return `${site.replace(everywhere, "/*\n  X-Robots-Tag: noindex\n").trimEnd()}

# The saved day. What worker.ts answers, under /data/live/ and at the maps' own names, sets its own headers.
/data/reader-search/*
${keep}
/data/parts/*
${keep}
/data/day/*.json
${keep}
# Without a type, static hosting packs these on the way, and the reader refuses a packed headline file.
/data/day/*.arrow
${keep}, no-transform
  Content-Type: application/octet-stream
/data/now.json
  Cache-Control: no-cache
`;
}

export interface Pieces {
  site: string;
  edition: string;
  out: string;
  day: string;
  maps?: readonly PinnedFile[];
  maxFiles?: number;
}

export function assemble({ site, edition, out, day, maps = [PINS.basemap, PINS.geo], maxFiles = MAX_FILES }: Pieces): { files: number; bytes: number } {
  const mapKeys = new Set(maps.map((pin) => pin.key));
  const named = walk(edition);
  for (const file of named) {
    if (!lstatSync(join(edition, file)).isFile()) throw new Error(`the bundle holds something that is not a file: ${file}`);
    if (!DATA_FILE.test(file) && !mapKeys.has(file)) throw new Error(`the bundle holds a file the preview does not use: ${file}`);
  }
  if (!named.includes("now.json")) throw new Error("the bundle has no now.json");
  const shown = newestDay(JSON.parse(readFileSync(join(edition, "now.json"), "utf8")));
  if (shown !== day) throw new Error(`the bundle shows ${shown}, but the approved day is ${day}`);

  rmSync(out, { recursive: true, force: true });
  cpSync(site, out, { recursive: true });
  if (existsSync(join(out, "data"))) throw new Error("the site already has a data folder");
  writeFileSync(join(out, "_headers"), previewHeaders(readFileSync(join(site, "_headers"), "utf8")));
  for (const file of named) {
    if (!mapKeys.has(file)) cpSync(join(edition, file), join(out, "data", storedPath(file)));
  }
  for (const pin of maps) {
    const bytes = readFileSync(join(edition, pin.key));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== pin.sha256 || bytes.length !== pin.bytes) throw new Error(`${pin.key} is not the pinned map`);
    for (let part = 0; part < partCount(pin.bytes); part++) {
      const target = join(out, partPath(pin, part));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes.subarray(part * PART_BYTES, (part + 1) * PART_BYTES));
    }
  }

  const problems = checkHeadersFile(readFileSync(join(out, "_headers"), "utf8"));
  const files = walk(out);
  if (files.length > maxFiles) problems.push(`${files.length} files, over Cloudflare's ${maxFiles}`);
  let total = 0;
  for (const file of files) {
    const { size } = lstatSync(join(out, file));
    total += size;
    if (size > MAX_FILE_BYTES) problems.push(`${file} is ${size} bytes, over Cloudflare's 25 MiB`);
  }
  if (problems.length) throw new Error(problems.join("\n"));
  return { files: files.length, bytes: total };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { edition: { type: "string" }, sample: { type: "boolean", default: false } } });
  if (values.sample === (values.edition !== undefined)) throw new Error("name the unpacked bundle with --edition, or take --sample");
  const edition = values.edition ?? mkdtempSync(join(tmpdir(), "globalens-sample-"));
  if (values.sample) writeSample(edition);
  const day = readSiteConfig().savedDay;
  if (!day) throw new Error("this build is not a preview: run free-preview/configure.ts, then build the site");
  const site = fileURLToPath(new URL("../out/", import.meta.url));
  const out = fileURLToPath(new URL("./dist/", import.meta.url));
  const { files, bytes } = assemble({ site, edition, out, day, ...(values.sample ? { maps: [] } : {}) });
  if (values.sample) rmSync(edition, { recursive: true });
  console.log(`assemble: ${day}, ${files} files, ${(bytes / 1024 / 1024).toFixed(0)} MiB in ${out}`);
}
