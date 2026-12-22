// The invented day that a pull request's preview shows (ADR-0038): the browser tests' own feed.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const FEED = fileURLToPath(new URL("../e2e/fixtures/lens-feed/", import.meta.url));

/** The newest UTC day a now.json names. */
export function newestDay(now: unknown): string {
  const streams = Object.values((now as { streams: Record<string, { stamp: string } | null> }).streams);
  return streams.flatMap((stream) => (stream ? [stream.stamp.slice(0, 10)] : [])).sort().at(-1) ?? "none";
}

export const sampleDay = (): string => newestDay(JSON.parse(readFileSync(join(FEED, "now.json"), "utf8")));

/** Copies the feed without the script that made it. */
export function writeSample(folder: string): void {
  for (const entry of ["live", "now.json"]) cpSync(join(FEED, entry), join(folder, entry), { recursive: true });
}
