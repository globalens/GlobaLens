// Which Protomaps daily build to extract from (P1 task 18).
//
//   node build/resolve.ts --builds builds.json --newest
//   node build/resolve.ts --builds builds.json --key 20261128.pmtiles
//   node build/resolve.ts --builds builds.json --pins pins.json
//
// builds.json is https://build-metadata.protomaps.dev/builds.json. Prints the chosen build as
// JSON. Only builds of basemap schema 4 are taken: the Protomaps layers of the style are written
// for that schema, and a new major is a change to the style, made by hand.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

export const SCHEMA_MAJOR = 4;

export interface ProtomapsBuild {
  key: string;
  version: string;
  size: number;
  b3sum?: string;
}

const DAILY = /^\d{8}\.pmtiles$/;
const VERSION = /^(\d+)\.\d+\.\d+$/;

function builds(list: unknown): ProtomapsBuild[] {
  if (!Array.isArray(list)) throw new Error("the builds list is not a JSON array");
  const found: ProtomapsBuild[] = [];
  for (const entry of list as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const { key, version, size, b3sum } = entry as Record<string, unknown>;
    if (typeof key !== "string" || !DAILY.test(key)) continue;
    if (typeof version !== "string" || Number(VERSION.exec(version)?.[1]) !== SCHEMA_MAJOR) continue;
    if (typeof size !== "number" || !Number.isSafeInteger(size)) continue;
    found.push(typeof b3sum === "string" ? { key, version, size, b3sum } : { key, version, size });
  }
  return found;
}

export function newestBuild(list: unknown): ProtomapsBuild {
  const newest = builds(list).sort((a, b) => b.key.localeCompare(a.key))[0];
  if (!newest) throw new Error(`no daily build of basemap schema ${SCHEMA_MAJOR} in the list`);
  return newest;
}

export function findBuild(list: unknown, key: string): ProtomapsBuild {
  const build = builds(list).find((candidate) => candidate.key === key);
  if (!build) {
    throw new Error(`${key} is no longer listed: rebuild from the newest build (build.sh --newest)`);
  }
  return build;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      builds: { type: "string" },
      newest: { type: "boolean", default: false },
      key: { type: "string" },
      pins: { type: "string" },
    },
  });
  if (values.builds === undefined) throw new Error("--builds is required");
  const list: unknown = JSON.parse(readFileSync(values.builds, "utf8"));
  let build: ProtomapsBuild;
  if (values.newest) {
    build = newestBuild(list);
  } else {
    const pins = values.pins === undefined ? undefined : (JSON.parse(readFileSync(values.pins, "utf8")) as { basemap: { source: { protomaps: string } } });
    const key = values.key ?? pins?.basemap.source.protomaps;
    if (key === undefined) throw new Error("give --newest, --key or --pins");
    build = findBuild(list, key);
  }
  process.stdout.write(`${JSON.stringify(build)}\n`);
}

if (import.meta.main) main();
