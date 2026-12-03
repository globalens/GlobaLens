"use client";

import { type LensCap } from "@globalens/lens/cap";
import { langByIndex, ListRow, strings } from "@globalens/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { LensQuery, type LensPage, type RankedTitle, type TitleEntry } from "./query";
import { areaGroups, type AreaCode } from "./areas";
import { SpatialReader } from "./spatial-reader";
import { TitleCache } from "./title-cache";
import { finishRows, prepareRows } from "./row-motion";
import styles from "./results.module.css";

export interface LensResultsProps<T extends TitleEntry> {
  base: string;
  entries: readonly T[];
  vectorsFor: (entry: T) => Float32Array;
  cap: LensCap | null;
  moving: boolean;
  language?: number | null;
  limited: boolean;
  onCopiesOpen?: (() => void) | undefined;
  areaCodes: readonly AreaCode[];
}

interface Selection {
  query: LensQuery;
  abort: AbortController;
  busy: boolean;
}

function focusHeadline(event: KeyboardEvent<HTMLUListElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("li a[href]")];
  const i = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (i < 0) return;
  const next = links[i + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

function ResultsPage<T extends TitleEntry>({base, entries, cap, vectorsFor, moving, limited, language, area, cache, spatial, onCopiesOpen}:
  Omit<LensResultsProps<T>, "areaCodes"> & {area?: AreaCode; cache: TitleCache; spatial: SpatialReader}) {
  const active = useRef<Selection | null>(null);
  const [page, setPage] = useState<LensPage | null>(null);
  const display = useMemo(() => (page?.rows ?? []).filter(row =>
    language == null || row.lang === language), [page, language]);
  const [status, setStatus] = useState<"busy" | "ready" | "error">("busy");
  const [clock, setClock] = useState(0);
  const [retry, setRetry] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const displayed = useRef<RankedTitle[]>([]);
  const motion = useRef<{positions: Map<Element, number>; signal: AbortSignal} | null>(null);
  useLayoutEffect(() => {
    displayed.current = display;
    if (motion.current) {
      finishRows(list.current, motion.current.positions, motion.current.signal);
      motion.current = null;
    }
  }, [display]);

  async function advance(selection: Selection) {
    if (selection.busy || selection.abort.signal.aborted) return;
    selection.busy = true;
    setStatus("busy");
    try {
      const next = await selection.query.next(selection.abort.signal);
      if (!selection.abort.signal.aborted) {
        const signal = selection.abort.signal;
        // An incomplete first batch has no current rows yet. Clear the previous view as
        // soon as that result arrives; keep motion only when there is a replacement ranking.
        const positions = next.more && !next.rows.length ? null :
          await prepareRows(list.current, displayed.current, next.rows, signal);
        if (signal.aborted) return;
        motion.current = positions ? {positions, signal} : null;
        setPage(next);
        setClock(Date.now());
        setStatus("ready");
      }
    } catch {
      if (!selection.abort.signal.aborted) setStatus("error");
    } finally {
      selection.busy = false;
    }
  }

  useEffect(() => {
    if (!cap || moving) return;
    const abort = new AbortController();
    try {
      const selection = { query: new LensQuery(base, entries, cap, vectorsFor, fetch, area, language, cache, "", spatial), abort, busy: false };
      active.current = selection;
      void advance(selection);
    } catch {
      setStatus("error");
    }
    return () => {
      abort.abort();
      active.current = null;
    };
  }, [base, cap, entries, moving, vectorsFor, retry, area, language, cache, spatial]);

  const copy = strings.headlines;
  return (
    <div className={styles.results} aria-busy={moving || status === "busy"}>
      {display.length > 0 && (
        <ul ref={list} className={styles.rows} onKeyDown={focusHeadline}>
          {display.map(row => (
            <ListRow key={row.hash} title={row.title} href={row.url ?? ""} outlet={row.outlet}
              lang={langByIndex(row.lang)?.tag ?? "und"} at={row.t * 60_000} now={clock}
              onCopiesOpen={onCopiesOpen}
              copies={row.copies ? { copies: row.copies, outlets: row.outlets, byOutlet: row.byOutlet } : undefined} />
          ))}
        </ul>
      )}
      {!moving && status === "error" && (
        <div className={styles.actions}>
          <span role="status">{display.length ? copy.failedShowing : copy.failed}</span>
          <button type="button" onClick={() => {
            if (active.current) void advance(active.current);
            else setRetry(n => n + 1);
          }}>{strings.states.retry}</button>
        </div>
      )}
      {!moving && status === "busy" && <p role="status">{display.length ? copy.updating : copy.loading}</p>}
      {!moving && status === "ready" && page && !page.rows.length && (
        <p role="status">{page.more ? copy.continue : area ? copy.areaEmpty : limited ? copy.limitedEmpty : copy.empty}</p>
      )}
      {!moving && status !== "error" && page?.more && (
        <div className={styles.actions}>
          <button type="button" disabled={status === "busy"} onClick={() => {
            if (active.current) void advance(active.current);
          }}>{copy.older}</button>
        </div>
      )}
    </div>
  );
}

export function LensResults<T extends TitleEntry>({areaCodes, ...view}: LensResultsProps<T>) {
  const cache = useMemo(() => new TitleCache(view.base), [view.base]);
  const spatial = useMemo(() => new SpatialReader(), []);
  useEffect(() => () => spatial.close(), [spatial]);
  const groups = useMemo(() => areaGroups(view.entries, areaCodes, view.language), [view.entries, areaCodes, view.language]);
  const [opened, setOpened] = useState<{cap: LensCap; language: number | null; group: AreaCode} | null>(null);
  const copy = strings.headlines;
  return (
    <section aria-label={copy.list} data-language={view.language == null ? "all" : langByIndex(view.language)?.tag ?? "und"}>
      <ResultsPage key={view.language ?? "all"} {...view} cache={cache} spatial={spatial} />
      {groups.map(group => {
        const key = group.kind + "/" + group.code;
        const expanded = opened !== null && opened.cap === view.cap && opened.language === (view.language ?? null) &&
          opened.group.kind === group.kind && opened.group.code === group.code;
        return (
          <div className={styles.group} key={key}>
            <button type="button" aria-expanded={expanded} disabled={view.moving} onClick={() => {
              if (view.cap) setOpened(expanded ? null : {cap:view.cap, language:view.language ?? null, group:{kind:group.kind, code:group.code}});
            }}>
              <span>{group.kind === 1 ? copy.country : group.kind === 2 ? copy.state : copy.region}</span>
              <bdi>{group.code}</bdi><span>{group.count}</span>
            </button>
            {expanded && <ResultsPage {...view} cache={cache} spatial={spatial} area={opened.group} />}
          </div>
        );
      })}
    </section>
  );
}
