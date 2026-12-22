// The shell's plain states (design note Q7; frame 2, column C): which blocks the panel shows.
// Pure: the data hook, the WebGL probe and (from task 14) the Lens feed it.
import { lastDataTime, staleness, type NowDoc, type StreamName } from "../data/now";

/** Loading shows nothing under 1 s, then a skeleton (plan §4, the NN/g thresholds). */
export const LOADING_QUIET_MS = 1000;

export type DataState =
  | { phase: "loading"; since: number }
  | { phase: "ready"; now: NowDoc }
  /** `saved` is set when the view asked for is a shared link's, not the live one. `atLimit` is set when the
   * free preview is out of reads for the day. */
  | { phase: "failed"; lastGood: NowDoc | null; saved?: "gone" | "unreachable"; atLimit?: true };

export type WebGLState = "unknown" | "available" | "unavailable";

export type PanelBlock =
  | { kind: "loading" }
  | { kind: "failed"; lastDataAt: number | null }
  | { kind: "day-limit" }
  | { kind: "stale"; streams: StreamName[]; since: number }
  | { kind: "paused"; since: number }
  | { kind: "saved"; at: number }
  | { kind: "saved-failed"; gone: boolean }
  | { kind: "empty" }
  | { kind: "no-webgl" };

export interface PanelInput {
  data: DataState;
  nowMs: number;
  webgl: WebGLState;
  /** Set by the Lens (task 14) when the ring holds no located coverage. */
  lensEmpty?: boolean;
  /** The whole site is one saved day (the free preview). The top bar says so, and it is never late or paused. */
  savedDay?: boolean;
}

export function panelBlocks({ data, nowMs, webgl, lensEmpty = false, savedDay = false }: PanelInput): PanelBlock[] {
  const blocks: PanelBlock[] = [];
  if (data.phase === "loading") {
    if (nowMs - data.since >= LOADING_QUIET_MS) blocks.push({ kind: "loading" });
  } else if (data.phase === "failed" && data.atLimit) {
    // Before "saved": no link to the preview can load until midnight UTC, and a retry cannot work.
    blocks.push({ kind: "day-limit" });
  } else if (data.phase === "failed" && data.saved) {
    blocks.push({ kind: "saved-failed", gone: data.saved === "gone" });
  } else if (data.phase === "failed") {
    blocks.push({ kind: "failed", lastDataAt: data.lastGood ? lastDataTime(data.lastGood) : null });
  } else {
    // A shared link shows one published edition. Its age says nothing about the live feeds. On a saved
    // day there is no live edition to go to, so the link needs no notice of its own.
    if (data.now.frozen && !savedDay) blocks.push({ kind: "saved", at: lastDataTime(data.now) });
    const state = savedDay || data.now.frozen ? {kind: "fresh"} as const : staleness(data.now, nowMs);
    if (state.kind === "gdelt") {
      const {english, translated} = data.now.streams;
      if (state.streams.length === 2 && english && translated && english.stamp !== translated.stamp) {
        blocks.push({kind: "stale", streams: ["english"], since: english.stamp},
          {kind: "stale", streams: ["translated"], since: translated.stamp});
      } else {
        blocks.push({kind: "stale", streams: state.streams, since: state.since});
      }
    } else if (state.kind === "paused") blocks.push({ kind: "paused", since: state.since });
    if (lensEmpty) blocks.push({ kind: "empty" });
  }
  if (webgl === "unavailable") blocks.push({ kind: "no-webgl" });
  return blocks;
}
