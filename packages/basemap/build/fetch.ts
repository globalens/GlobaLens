// Fetch the pinned Natural Earth files and check them (P1 task 18).
//
//   node build/fetch.ts --sources build/sources.json --cache DIR --out DIR
//
// Writes DIR/ne-countries.geojson and DIR/ne-adm1.geojson. A cached file is used when its
// SHA-256 and size match sources.json; anything that does not match is refused, never used.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

export interface PinnedDownload {
  name: "countries" | "adm1";
  url: string;
  sha256: string;
  bytes: number;
}

interface SourcesFile {
  naturalEarth: { commit: string; files: Record<"countries" | "adm1", { path: string; sha256: string; bytes: number }> };
}

const REPOSITORY = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector";

export function naturalEarthFiles(sources: SourcesFile): PinnedDownload[] {
  const { commit, files } = sources.naturalEarth;
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`sources.json: Natural Earth's commit must be a full commit SHA, not ${commit}`);
  return (["countries", "adm1"] as const).map((name) => {
    const { path, sha256, bytes } = files[name];
    if (!/^[0-9a-f]{64}$/.test(sha256) || !Number.isSafeInteger(bytes) || !/^[\w./-]+$/.test(path)) {
      throw new Error(`sources.json: ${name} needs a path, a SHA-256 and a size`);
    }
    return { name, url: `${REPOSITORY}/${commit}/${path}`, sha256, bytes };
  });
}

export function verified(data: Uint8Array, pin: Pick<PinnedDownload, "name" | "sha256" | "bytes">): Uint8Array {
  if (data.length !== pin.bytes) throw new Error(`${pin.name}: ${data.length} bytes, expected ${pin.bytes}`);
  const digest = createHash("sha256").update(data).digest("hex");
  if (digest !== pin.sha256) throw new Error(`${pin.name}: SHA-256 ${digest}, expected ${pin.sha256}`);
  return data;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { sources: { type: "string" }, cache: { type: "string" }, out: { type: "string" } } });
  if (values.sources === undefined || values.cache === undefined || values.out === undefined) {
    throw new Error("--sources, --cache and --out are required");
  }
  const sources = JSON.parse(readFileSync(values.sources, "utf8")) as SourcesFile;
  mkdirSync(values.cache, { recursive: true });
  mkdirSync(values.out, { recursive: true });
  for (const file of naturalEarthFiles(sources)) {
    const cached = join(values.cache, file.sha256);
    let data: Uint8Array;
    if (existsSync(cached)) {
      data = verified(readFileSync(cached), file);
    } else {
      const response = await fetch(file.url);
      if (!response.ok) throw new Error(`${file.name}: ${file.url} answered ${response.status}`);
      data = verified(new Uint8Array(await response.arrayBuffer()), file);
      writeFileSync(cached, data);
    }
    writeFileSync(join(values.out, `ne-${file.name}.geojson`), data);
    process.stdout.write(`natural earth ${file.name}: ${data.length} bytes, SHA-256 checked\n`);
  }
}

if (import.meta.main) await main();
