// Point a build of the site at the free preview's own address and saved day (ADR-0037).
//
//   node free-preview/configure.ts --host globalens-preview.<account>.workers.dev
//   node free-preview/configure.ts --host globalens-pr-<number>.<account>.workers.dev --sample
//
// It writes site.config.json in the working copy that is about to be built. Nothing commits it.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readSiteConfig, type SiteConfig } from "../scripts/lib/site.ts";
import { sampleDay } from "./sample.ts";

export interface Edition {
  day: string | null;
  sha256: string | null;
  bytes: number | null;
}

export function readEditionPin(path: string | URL = new URL("./edition.json", import.meta.url)): Edition {
  return JSON.parse(readFileSync(path, "utf8")) as Edition;
}

/** The approved day, checked, or an error that says what is missing. */
export function approvedDay({ day, sha256, bytes }: Edition): string {
  if (day === null) throw new Error("edition.json names no approved day yet");
  const real = /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
  if (!real) throw new Error(`edition.json: "${day}" is not a day`);
  if (!/^[a-f0-9]{64}$/.test(sha256 ?? "") || !Number.isSafeInteger(bytes) || (bytes ?? 0) <= 0) {
    throw new Error("edition.json: a day needs the bundle's sha256 and bytes");
  }
  return day;
}

export function previewConfig(config: SiteConfig, host: string, day: string): SiteConfig {
  if (!/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*\.workers\.dev$/.test(host)) throw new Error(`not a workers.dev host: ${host}`);
  return {
    ...config,
    production: { site: host, dataPlane: `https://${host}/data/` },
    preview: { siteSuffix: null, dataPlane: null },
    savedDay: day,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { host: { type: "string" }, sample: { type: "boolean", default: false } } });
  const target = new URL("../site.config.json", import.meta.url);
  const day = values.sample ? sampleDay() : approvedDay(readEditionPin());
  writeFileSync(target, `${JSON.stringify(previewConfig(readSiteConfig(target), values.host ?? "", day), null, 2)}\n`);
  console.log(`configure: the build will show ${day}`);
}
