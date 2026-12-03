import {readerStrings as copy} from "@globalens/ui";
import {useEffect, useState} from "react";
import {useGlobeStage} from "../globe/provider";
import type {WindowSpan} from "./edition";
import styles from "./tools.module.css";

const spans = [[1,copy.hour],[6,copy.sixHours],[24,copy.day]] as const;

export function Timeline() {
  const {coverage} = useGlobeStage();
  const {selection, selectEdition, hours, windowData} = coverage;
  const [playing,setPlaying] = useState(false);
  const index = selection.at === null ? hours.length - 1 : hours.indexOf(selection.at);
  const at = hours[index];
  function choose(next: number) {
    const hour = hours[next];
    if (hour !== undefined) selectEdition({at:hour,span:selection.at === null ? 1 : selection.span});
  }
  useEffect(() => {
    if (!playing || !windowData) return;
    if (index >= hours.length - 1) { setPlaying(false); return; }
    const timer = window.setTimeout(() => {
      const next = hours[index + 1];
      if (next !== undefined) selectEdition({at:next,span:selection.span});
    }, 2400);
    return () => clearTimeout(timer);
  }, [playing,windowData,index,hours,selection.span,selectEdition]);
  useEffect(() => {
    const hide = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  if (!hours.length) return <p role="status">{copy.noHours}</p>;
  const formatted = at === undefined ? copy.outsideDay : new Intl.DateTimeFormat(undefined,{
    month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short",
  }).format(at);
  return <section className={styles.timeline} aria-label={copy.time}>
    <div className={styles.timeHead}><strong>{formatted}</strong>
      <button type="button" disabled={selection.at === null && selection.span === 24} onClick={() => {
        setPlaying(false); selectEdition({at:null,span:24});
      }}>{copy.latest}</button></div>
    <input type="range" min={0} max={Math.max(0,hours.length-1)} value={Math.max(0,index)}
      aria-label={copy.replayHour} aria-valuetext={formatted} disabled={hours.length<2}
      onChange={event => { setPlaying(false); choose(Number(event.target.value)); }} />
    <div className={styles.timeActions}>
      <button type="button" aria-label={copy.previousHour} disabled={index <= 0}
        onClick={() => {setPlaying(false); choose(index-1);}}>‹</button>
      <button type="button" disabled={hours.length<2} onClick={() => {
        if (playing) setPlaying(false);
        else { if (index < 0 || index === hours.length-1) choose(0); setPlaying(true); }
      }}>{playing ? copy.pause : copy.replay}</button>
      <button type="button" aria-label={copy.nextHour} disabled={index >= hours.length-1}
        onClick={() => {setPlaying(false); choose(index+1);}}>›</button>
      <select aria-label={copy.duration} value={selection.span}
        onChange={event => { setPlaying(false); selectEdition({...selection,span:Number(event.target.value) as WindowSpan}); }}>
        {spans.map(([span,label]) => <option key={span} value={span}>{label}</option>)}
      </select>
    </div>
  </section>;
}
