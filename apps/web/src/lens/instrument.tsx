"use client";

import {strings} from "@globalens/ui";
import {useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref} from "react";
import {vectorsFor, type CoverageEntry} from "../globe/coverage";
import type {CameraSample} from "../globe/interactive-map";
import type {RankedTitle} from "./query";
import {LiveMeter} from "./live-meter";
import {ReadoutTiming} from "./readout-timing";
import styles from "./instrument.module.css";

export interface InstrumentHandle {
  sample(camera:CameraSample):void;
}

const format = new Intl.NumberFormat("en-US");
const copy = strings.instrument;
const label = (n:number, one:string, many:string) => format.format(n) + " " + (n === 1 ? one : many);

interface Props {
  ref:Ref<InstrumentHandle>;
  /** The counted window: the entries that phones and desktops share (strings.instrument.scope). */
  entries:readonly CoverageEntry[];
  camera:CameraSample;
  language:number | null;
  topic:string;
  compact:boolean;
  /** The ring's reach in words, for screens with room for it. */
  within:string;
  /** Topic rows on the map, or null while the current page is still loading. */
  matches:readonly RankedTitle[] | null;
  /** Whether the timing panel is open, or null until the visitor first opens it. */
  timing:boolean | null;
  onToggleTiming():void;
}

/** Numeric text updates on the map's camera callback, independently of headline I/O and motion. */
export function Instrument({ref, entries, camera, language, topic, compact, within, matches, timing, onToggleTiming}:Props) {
  const root = useRef<HTMLDivElement>(null), city = useRef<HTMLElement>(null), sources = useRef<HTMLSpanElement>(null), tongues = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(new ReadoutTiming());
  const open = timing === true;
  const [stats, setStats] = useState<ReturnType<ReadoutTiming["stats"]>>(null);
  const meter = useRef<LiveMeter | null>(null);
  const latest = useRef({camera,language,open});
  useLayoutEffect(() => { latest.current = {camera,language,open}; }, [camera,language,open]);
  useEffect(() => {
    // The previous window's numbers no longer describe the ring while the new one prepares.
    if (root.current) { delete root.current.dataset["prepared"]; delete root.current.dataset["counted"]; }
    if (topic) return;
    const columns = entries.map(entry => ({vectors:vectorsFor(entry), lang:entry.data.points.lang, outlet:entry.data.points.outlet}));
    elapsed.current = new ReadoutTiming();
    setStats(null);
    const current = new LiveMeter(columns, (counts,start,prepared) => {
      if (!root.current || !city.current || !sources.current || !tongues.current) return;
      // Browser checks read where the outlet index was built: page, worker or fallback.
      root.current.dataset["prepared"] = prepared;
      // Over an empty place the line goes away. The list says that there is no news.
      root.current.dataset["counted"] = String(counts.reports);
      city.current.textContent = label(counts.reports,copy.report,copy.reports);
      sources.current.textContent = label(counts.outlets,copy.outlet,copy.outlets);
      tongues.current.textContent = label(counts.languages,copy.language,copy.languages);
      if (start !== null) elapsed.current.add(performance.now() - start);
      if (latest.current.open) setStats(elapsed.current.stats());
    });
    meter.current = current;
    current.read(latest.current.camera,latest.current.language,null);
    return () => { meter.current = null; current.close(); };
  }, [entries,topic]);
  useLayoutEffect(() => { meter.current?.read(camera,language,null); }, [camera,language]);
  // Opening the panel shows the readings gathered while it was closed.
  useEffect(() => { if (open) setStats(elapsed.current.stats()); }, [open]);
  useImperativeHandle(ref, () => ({
    sample(next) { meter.current?.read(next, latest.current.language, performance.now()); },
  }), []);
  useEffect(() => {
    // On a fresh landing the body owns focus. After navigation the map's own
    // handler or the active reader control owns the keystroke.
    const landingKey = (event:KeyboardEvent) => {
      if (event.target !== document.body || event.defaultPrevented || event.repeat || event.isComposing ||
          !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== "p" ||
          document.querySelector('dialog[open], [data-shortcuts="off"]')) return;
      event.preventDefault();
      onToggleTiming();
    };
    document.addEventListener("keydown",landingKey);
    return () => document.removeEventListener("keydown",landingKey);
  }, [onToggleTiming]);
  const matchCounts = useMemo(() => {
    if (!matches) return null;
    const outlets = new Set<string>();
    const languages = new Set<number>();
    for (const story of matches) {
      if (story.outlet) outlets.add(story.outlet);
      for (const outlet of story.byOutlet ?? []) if (outlet.outlet) outlets.add(outlet.outlet);
      for (const language of story.languages) if (language !== 255) languages.add(language);
    }
    return [label(outlets.size,copy.outlet,copy.outlets), label(languages.size,copy.language,copy.languages)] as const;
  }, [matches]);
  // React writes a topic's counts. The meter writes the others between renders.
  return <div ref={root} className={styles.instrument} data-lens-readout data-topic={topic ? matches?.length ?? 0 : undefined} data-compact={compact || undefined}>
    <p className={styles.reading} role="region" aria-label={copy.name}>
      {topic ? <><b key="topic">{label(matches?.length ?? 0,copy.match,copy.matches)}</b><span key="t1">{matchCounts?.[0]}</span>
        <span key="t2" className={styles.roomy}>{matchCounts?.[1]}</span></> : <>
        <b key="city" ref={city} /><span key="s1" ref={sources} /><span key="s2" ref={tongues} className={styles.roomy} />
      </>}
      {/* The heading of the list says it to the eye. */}
      <span className="visually-hidden" aria-label={strings.globe.radius}>{within}</span>
    </p>
    {open && <section className={styles.timing} aria-label={copy.timing}
      data-p95={stats?.p95} data-samples={stats?.count ?? 0}>
      <b>{copy.timing}</b>
      <span>{copy.interval}</span>
      {topic && <span>{copy.topicTiming}</span>}
      {!topic && stats && <>
        <strong>{stats.p95.toFixed(1)} {copy.milliseconds} <small>{copy.p95}</small></strong>
        <span>{label(stats.count,copy.sample,copy.samples)}</span>
      </>}
      {!topic && !stats && <span>{copy.turn}</span>}
    </section>}
    {/* Shift+P moves no focus, so say when the panel opens or closes. */}
    <p className="visually-hidden" role="status">{timing === null ? "" : open ? copy.timingShown : copy.timingHidden}</p>
  </div>;
}
