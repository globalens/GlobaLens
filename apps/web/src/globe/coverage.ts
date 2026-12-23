import {decodeLocally,loadDecoder,openPointDecoder} from "../data/point-decoder";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DecodedPointShard } from "@globalens/lens/point-shard";
import { decodeUnitVectors } from "@globalens/lens/cap";
import type { PointWindow, PointWindowEntry } from "../data/point-window";
import type { NowDoc } from "../data/now";
import { dataPlaneBase } from "../data/base";
import { DayLimit } from "../data/day-limit";
import { SITE_HOSTS } from "../data/hosts";
import { ObjectGone } from "../data/point-window-http";

import { latestEdition, readEdition, writeEdition, type Edition } from "../reader/edition";
import { COMPACT_QUERY } from "./geometry";
import { replaceView } from "./view-state";

export type Coverage = PointWindow<DecodedPointShard>;
export type CoverageEntry = PointWindowEntry<DecodedPointShard>;
const loadReader = () => import("../data/point-window");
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
  const [selection, setSelection] = useState<Edition>(latestEdition);
  const [restored, setRestored] = useState(false);
  // A new hour of the same view keeps the last one on the page until it is ready. A new place does not:
  // its headlines must never be mistaken for another edition's.
  const [hold, setHold] = useState(true);
  useEffect(() => {
    // Their code comes while now.json is on its way, not after it. A computer decodes in this thread.
    const early = [loadReader(), ...(window.matchMedia(COMPACT_QUERY).matches ? [] : [loadDecoder()])];
    // The load that needs them asks again, and says what went wrong.
    for (const code of early) code.catch(() => undefined);
  }, []);
  useEffect(() => {
    const restore = () => { setHold(false); setSelection(readEdition(new URL(location.href))); setRestored(true); };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const selectEdition = useCallback((next: Edition, holdPage = true) => {
    setHold(holdPage);
    setSelection(next);
    replaceView(url => writeEdition(url, next));
  }, []);
  const [snapshot, setSnapshot] = useState<{windowData: Coverage; now: NowDoc} | null>(null);
  const [failed, setFailed] = useState(false);
  const [gone, setGone] = useState(false);
  const [atLimit, setAtLimit] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const previous = useRef<{data:Coverage; frozen:string | undefined} | null>(null);
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    if (!now || !restored) return;
    const pointer = now;
    const abort = new AbortController();
    const media = window.matchMedia(COMPACT_QUERY);
    let version = 0;
    let request: AbortController | undefined;

    async function load() {
      request?.abort();
      request = new AbortController();
      const signal = AbortSignal.any([abort.signal, request.signal]);
      const current = ++version;
      setFailed(false);
      setAtLimit(false);
      const decoder = media.matches && !previous.current
        ? openPointDecoder(signal,(shard,buffer) => vectors.set(shard,buffer)) : null;
      try {
        const base = dataPlaneBase(new URL(location.href), SITE_HOSTS);
        if (!base) throw new Error("unconfigured data plane");
        const {loadPointWindow, PHONE_POINT_LIMIT} = await loadReader();
        const next = await loadPointWindow({
          base, now: pointer, selection, signal, previous: previous.current?.frozen === pointer.frozen ? previous.current?.data : null,
          maxPoints: media.matches ? PHONE_POINT_LIMIT : 300_000, decode: decoder?.decode ?? decodeLocally,
          ...(decoder && {fetcher:decoder.fetcher}),
        });
        if (signal.aborted || current !== version) return;
        // Validate and normalize before publishing a window for queries or rendering.
        for (const entry of next.entries) vectorsFor(entry);
        previous.current = {data:next, frozen:pointer.frozen};
        setSnapshot({windowData: next, now: pointer});
      } catch (error) {
        if (!signal.aborted && current === version) {
          setGone(error instanceof ObjectGone);
          setAtLimit(error instanceof DayLimit);
          setFailed(true);
        }
      } finally { decoder?.close(); }
    }

    void load();
    media.addEventListener("change", load);
    return () => {
      abort.abort();
      media.removeEventListener("change", load);
    };
  }, [now, attempt, selection, restored]);
  const sameEdition = !!snapshot && !!now && snapshot.now.frozen === now.frozen;
  const lost = failed && gone;
  const matches = sameEdition && snapshot.windowData.selection?.at === selection.at &&
    snapshot.windowData.selection.span === selection.span;
  return { selection, selectEdition, hours:(sameEdition && snapshot.windowData.hours) || [],
    hourlyCounts:(sameEdition && snapshot.windowData.hourlyCounts) || [],
    // Rows wait on the page for an hour that is loading, not for one that has been deleted.
    windowData:matches || (hold && sameEdition && !lost) ? snapshot.windowData : null,
    // The globe never goes dark between two windows of one edition.
    mapData:sameEdition ? snapshot.windowData : null, current:matches, shownNow: sameEdition ? snapshot.now : null, failed, atLimit, gone: lost, retry };
}
