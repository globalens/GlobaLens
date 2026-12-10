"use client";

import {strings} from "@globalens/ui";
import {useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref} from "react";
import {vectorsFor, type CoverageEntry} from "../globe/coverage";
import type {CameraSample} from "../globe/interactive-map";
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
}

/** Numeric text updates on the map's camera callback, independently of headline I/O and motion. */
export function Instrument({ref, entries, camera, language, stories, areaReports, topic, compact}:Props) {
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
  useImperativeHandle(ref, () => ({
    sample(next) { meter.current?.read(next, latest.current.language, performance.now()); },
    toggleTiming() {
      setStats(elapsed.current.stats());
      setTiming(open => !open);
    },
  }), []);
  const storiesLabel = stories === null ? copy.findingStories : label(stories,copy.story,copy.stories);
  return <div className={styles.instrument} data-compact={compact || undefined}>
    <section className={styles.reading} aria-label={copy.name}>
      {topic ? <b>{copy.topicMatches}</b> : <>
        <b ref={city}>{copy.measuring}</b>
        <span ref={sources} />
      </>}
      <span>{storiesLabel}</span>
      {!topic && areaReports !== null && areaReports > 0 &&
        <span className={styles.area}>{label(areaReports,copy.areaReport,copy.areaReports)}</span>}
    </section>
    {timing && <section className={styles.timing} aria-label={copy.timing}
      data-p95={stats?.p95} data-samples={stats?.count ?? 0}>
      <b>{copy.timing}</b>
      {stats ? <>
        <strong>{stats.p95.toFixed(1)} {copy.milliseconds} <small>{copy.p95}</small></strong>
        <span>{label(stats.count,copy.sample,copy.samples)}</span>
      </> : <span>{copy.turn}</span>}
    </section>}
  </div>;
}
