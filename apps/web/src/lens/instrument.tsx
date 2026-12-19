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
  stories:number | null;
  areaReports:number | null;
  topic:string;
  compact:boolean;
  /** Topic rows on the map, or null while the current page is still loading. */
  matches:readonly RankedTitle[] | null;
  /** Whether the timing panel is open, or null until the visitor first opens it. */
  timing:boolean | null;
  onToggleTiming():void;
}

/** Numeric text updates on the map's camera callback, independently of headline I/O and motion. */
export function Instrument({ref, entries, camera, language, stories, areaReports, topic, compact, matches, timing, onToggleTiming}:Props) {
  const root = useRef<HTMLDivElement>(null), city = useRef<HTMLElement>(null), sources = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(new ReadoutTiming());
  const open = timing === true;
  const [stats, setStats] = useState<ReturnType<ReadoutTiming["stats"]>>(null);
  const meter = useRef<LiveMeter | null>(null);
  const latest = useRef({camera,language,open});
  useLayoutEffect(() => { latest.current = {camera,language,open}; }, [camera,language,open]);
  useEffect(() => {
    // The previous window's numbers no longer describe the ring while the new one prepares.
    if (city.current) city.current.textContent = copy.measuring;
    if (sources.current) sources.current.textContent = "";
    if (root.current) delete root.current.dataset["prepared"];
    if (topic) return;
    const columns = entries.map(entry => ({vectors:vectorsFor(entry), lang:entry.data.points.lang, outlet:entry.data.points.outlet}));
    elapsed.current = new ReadoutTiming();
    setStats(null);
    const current = new LiveMeter(columns, (counts,start,prepared) => {
      if (!city.current || !sources.current) return;
      // Browser checks read where the outlet index was built: page, worker or fallback.
      if (root.current) root.current.dataset["prepared"] = prepared;
      city.current.textContent = label(counts.reports,copy.report,copy.reports);
      sources.current.textContent = label(counts.outlets,copy.outlet,copy.outlets) + " · " +
        label(counts.languages,copy.language,copy.languages);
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
    return label(outlets.size,copy.outlet,copy.outlets) + " · " + label(languages.size,copy.language,copy.languages);
  }, [matches]);
  const count = topic ? matches?.length : stories;
  return <div ref={root} className={styles.instrument} data-lens-readout data-compact={compact || undefined}>
    <section className={styles.reading} aria-label={copy.name}>
      {topic ? <><b>{copy.topicMatches}</b><span>{matchCounts ?? copy.measuring}</span></> : <>
        <b ref={city}>{copy.measuring}</b>
        <span ref={sources} />
      </>}
      {count != null && <span>{label(count,copy.story,copy.stories)}</span>}
      {!topic && areaReports !== null && areaReports > 0 &&
        <span className={styles.area}>{label(areaReports,copy.areaReport,copy.areaReports)}</span>}
    </section>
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
