import { langByIndex } from "@globalens/ui";
import type { NowDoc } from "../data/now";

export function globeClocks(doc: NowDoc | null, nowMs: number, language: number | null) {
  const stream = language === null ? "all" : langByIndex(language)?.tag === "en" ? "english" : "translated";
  const clocks = !doc ? [] : stream === "all" ? Object.values(doc.streams) : [doc.streams[stream]];
  const stamps = clocks.flatMap(clock => clock ? [clock.stamp] : []);
  const latest = stamps.length ? Math.max(...stamps) : null;
  return {stream, minutes:latest === null ? null : Math.max(0, Math.floor((nowMs - latest) / 60_000)), latest} as const;
}
