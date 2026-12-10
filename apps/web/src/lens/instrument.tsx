"use client";

import {strings} from "@globalens/ui";
import {useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref} from "react";
import {vectorsFor, type CoverageEntry} from "../globe/coverage";
import type {CameraSample} from "../globe/interactive-map";
import type {RankedTitle} from "./query";
import {LiveMeter} from "./live-meter";
import {ReadoutTiming} from "./readout-timing";
import styles from "./instrument.module.css";

export interface InstrumentHandle {
  sample(camera:CameraSample):void;
  toggleTiming():void;
}

const format = new Intl.NumberFormat("en-US");
const copy = strings.instrument;
const label = (n:number, one:string, many:string) => format.format(n) + " " + (n === 1 ? one : many);

interface Props {
  ref:Ref<InstrumentHandle>;
  entries:readonly CoverageEntry[];
  camera:CameraSample;
  language:number | null;
  stories:number | null;
  areaReports:number | null;
  topic:string;
  compact:boolean;
  matches:readonly RankedTitle[] | null;
}

/** Numeric text updates on the map's camera callback, independently of headline I/O and motion. */
export function Instrument({ref, entries, camera, language, stories, areaReports, topic, compact, matches}:Props) {
  const city = useRef<HTMLSpanElement>(null), sources = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(new ReadoutTiming());
  const [timing, setTiming] = useState(false);
  const [stats, setStats] = useState<ReturnType<ReadoutTiming["stats"]>>(null);
  const meter = useRef<LiveMeter | null>(null);
  const latest = useRef({camera,language,timing});
  useLayoutEffect(() => { latest.current = {camera,language,timing}; }, [camera,language,timing]);
  useEffect(() => {
    if (topic) return;
    const columns = entries.map(entry => ({vectors:vectorsFor(entry), lang:entry.data.points.lang, outlet:entry.data.points.outlet}));
    elapsed.current = new ReadoutTiming();
    setStats(null);
    const current = new LiveMeter(columns, (counts,start) => {
      if (!city.current || !sources.current) return;
      city.current.textContent = label(counts.reports,copy.report,copy.reports);
      sources.current.textContent = label(counts.outlets,copy.outlet,copy.outlets) + " · " +
        label(counts.languages,copy.language,copy.languages);
      if (start !== null) elapsed.current.add(performance.now() - start);
      if (latest.current.timing) setStats(elapsed.current.stats());
    });
    meter.current = current;
    current.read(latest.current.camera,latest.current.language,null);
    return () => { meter.current = null; current.close(); };
  }, [entries,topic]);
  useLayoutEffect(() => { meter.current?.read(camera,language,null); }, [camera,language]);
  const toggleTiming = useCallback(() => {
    setStats(elapsed.current.stats());
    setTiming(open => !open);
  }, []);
  useImperativeHandle(ref, () => ({
    sample(next) { meter.current?.read(next, latest.current.language, performance.now()); },
    toggleTiming,
  }), [toggleTiming]);
  useEffect(() => {
    // On a fresh landing the body owns focus. After navigation the map's own
    // handler or the active reader control owns the keystroke.
    const landingKey = (event:KeyboardEvent) => {
      if (event.target !== document.body || event.defaultPrevented || event.repeat || event.isComposing ||
          !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== "p" ||
          document.querySelector('dialog[open], [data-shortcuts="off"]')) return;
      event.preventDefault();
      toggleTiming();
    };
    document.addEventListener("keydown",landingKey);
    return () => document.removeEventListener("keydown",landingKey);
  }, [toggleTiming]);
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
  return <div className={styles.instrument} data-compact={compact || undefined}>
    <section className={styles.reading} aria-label={copy.name}>
      {topic ? <><b>{copy.topicMatches}</b><span>{matchCounts}</span></> : <>
        <b ref={city}>{copy.measuring}</b>
        <span ref={sources} />
      </>}
      {count != null && <span>{label(count,copy.story,copy.stories)}</span>}
      {!topic && areaReports !== null && areaReports > 0 &&
        <span className={styles.area}>{label(areaReports,copy.areaReport,copy.areaReports)}</span>}
    </section>
    {timing && <section className={styles.timing} aria-label={copy.timing}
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
  </div>;
}
