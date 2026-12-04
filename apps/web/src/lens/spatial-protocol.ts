import type { LensCap } from "@globalens/lens/cap";
import type { SpatialColumns, SpatialSelection } from "@globalens/lens/selection";

export type WorkerRequest =
  | { type: "window"; version: number; columns: readonly SpatialColumns[] }
  | { type: "select"; version: number; id: number; cap: LensCap; language: number | null };

export type WorkerReply =
  | { type: "ready"; version: number }
  | { type: "selection"; id: number; selections: SpatialSelection[] };
