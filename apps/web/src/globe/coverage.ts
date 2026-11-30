import { useCallback, useEffect, useRef, useState } from "react";
import type { DecodedPointShard } from "@globalens/lens/point-shard";
import { decodeUnitVectors } from "@globalens/lens/cap";
import type { PointWindow, PointWindowEntry } from "../data/point-window";
import type { NowDoc } from "../data/now";
import { dataPlaneBase } from "../data/base";
import { SITE_HOSTS } from "../data/hosts";

export type Coverage = PointWindow<DecodedPointShard>;
export type CoverageEntry = PointWindowEntry<DecodedPointShard>;
const vectors = new WeakMap<DecodedPointShard, Float32Array>();

export function vectorsFor({data}: CoverageEntry): Float32Array {
  let buffer = vectors.get(data);
  if (!buffer) {
    const { x, y, z } = data.points;
    buffer = decodeUnitVectors(x, y, z);
    vectors.set(data, buffer);
  }
  return buffer;
}

export function useCoverage(now: NowDoc | null) {
  const [snapshot, setSnapshot] = useState<{windowData: Coverage; now: NowDoc} | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const previous = useRef<Coverage | null>(null);
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    if (!now) return;
    const pointer = now;
    const abort = new AbortController();
    const media = window.matchMedia("(max-width: 767px)");
    let version = 0;
    let request: AbortController | undefined;

    async function load() {
      request?.abort();
      request = new AbortController();
      const signal = AbortSignal.any([abort.signal, request.signal]);
      const current = ++version;
      setFailed(false);
      try {
        const base = dataPlaneBase(new URL(location.href), SITE_HOSTS);
        if (!base) throw new Error("unconfigured data plane");
        const [{loadPointWindow}, {decodePointShard}] = await Promise.all([
          import("../data/point-window"), import("@globalens/lens/point-shard"),
        ]);
        const next = await loadPointWindow({
          base, now: pointer, signal, previous: previous.current,
          maxPoints: media.matches ? 100_000 : 300_000, decode: decodePointShard,
        });
        if (signal.aborted || current !== version) return;
        // Validate and normalize before publishing a window for queries or rendering.
        for (const entry of next.entries) vectorsFor(entry);
        previous.current = next;
        setSnapshot({windowData: next, now: pointer});
      } catch {
        if (!signal.aborted && current === version) setFailed(true);
      }
    }

    void load();
    media.addEventListener("change", load);
    return () => {
      abort.abort();
      media.removeEventListener("change", load);
    };
  }, [now, attempt]);
  return { windowData: snapshot?.windowData ?? null, shownNow: snapshot?.now ?? null, failed, retry };
}
