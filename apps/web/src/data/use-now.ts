"use client";

// Reads now.json from the data plane this host uses (Q22), keeps the newest seq, and refreshes
// while the page is visible. The panel's loading, failed and stale states come from here.
import { useCallback, useEffect, useRef, useState } from "react";

import {editionKey, sharedPass, frozenView} from "../reader/share";
import type { DataState } from "../shell/state";
import { dataPlaneBase } from "./base";
import { DayLimit } from "./day-limit";
import { SITE_HOSTS } from "./hosts";
import { FIRST_LOAD_BYTES, ObjectGone, UPDATE_BYTES, readNowResponse } from "./point-window-http";
import { newer, SEARCH_FOLDER, type NowDoc } from "./now";

/** How often a visible page asks for now.json again. The publisher writes it every pass. */
export const REFRESH_MS = 60_000;
// now.json is a small pointer. At the end of the skeleton interval, offer Retry.
const REQUEST_TIMEOUT_MS = 10_000;

/** What a load that failed leaves on the page. `shared` is true when a link asked for this edition. */
export function failedLoad(error: unknown, lastGood: NowDoc | null, shared: boolean): DataState {
  return { phase: "failed", lastGood, ...(error instanceof DayLimit && {atLimit: true as const}),
    ...(shared && {saved: error instanceof ObjectGone ? "gone" as const : "unreachable" as const}) };
}

export function useNowFeed(): { data: DataState; retry: () => void } {
  const [data, setData] = useState<DataState>(() => ({ phase: "loading", since: Date.now() }));
  const lastGood = useRef<NowDoc | null>(null);
  const selectedEdition = useRef<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    const request = new AbortController();
    inFlight.current = request;
    const timeout = window.setTimeout(() => request.abort(), REQUEST_TIMEOUT_MS);
    try {
      const base = dataPlaneBase(new URL(window.location.href), SITE_HOSTS);
      if (!base) throw new Error("no data plane is configured for this host");
      const url = new URL(location.href);
      const edition = editionKey(url);
      const pass = sharedPass(url);
      selectedEdition.current = frozenView(url);
      let doc: NowDoc;
      if (pass && !edition) {
        const {readSharedPass} = await import("./point-window");
        doc = await readSharedPass(base,pass,request.signal);
      } else {
        const file = edition ? SEARCH_FOLDER + edition + "/now.json" : "now.json";
        const response = await fetch(new URL(file,base), {
          cache:"no-store",credentials:"omit",redirect:"error",signal:request.signal,
        });
        doc = await readNowResponse(response,lastGood.current ? UPDATE_BYTES : FIRST_LOAD_BYTES);
      }
      if (edition && doc.search !== SEARCH_FOLDER + edition + "/") throw new Error("Different shared edition");
      if (inFlight.current !== request) return;
      const frozen = frozenView(url);
      lastGood.current = newer(lastGood.current, frozen ? {...doc, frozen} : doc);
      setData({ phase: "ready", now: lastGood.current });
    } catch (error) {
      if (inFlight.current === request) setData(failedLoad(error, lastGood.current, !!selectedEdition.current));
    } finally {
      window.clearTimeout(timeout);
      if (inFlight.current === request) inFlight.current = null;
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === "visible" && !frozenView(new URL(location.href))) void load();
    };
    const restore = () => {
      if (frozenView(new URL(location.href)) === selectedEdition.current) return;
      inFlight.current?.abort(); inFlight.current = null; lastGood.current = null;
      setData({phase:"loading",since:Date.now()});
      void load();
    };
    window.addEventListener("popstate",restore);
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("popstate",restore);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [load]);

  return { data, retry: () => void load() };
}
