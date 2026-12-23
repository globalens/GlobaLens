import {readerStrings as copy} from "@globalens/ui";
import {useEffect, useState} from "react";
import type {useGlobeStage} from "../globe/provider";
import {SAVED_DAY} from "../data/hosts";
import {lastDataTime} from "../data/now";
import {collectionRange, HOUR, type WindowSpan} from "./edition";
import styles from "./tools.module.css";

const spans = [[1,copy.hour],[6,copy.sixHours],[24,copy.day]] as const;

export function useDayPlayback(coverage:ReturnType<typeof useGlobeStage>["coverage"]) {
  const {selection, selectEdition, hours, hourlyCounts, shownNow, current} = coverage;
  const [playing,setPlaying] = useState(false);
  const index = selection.at === null ? hours.length - 1 : hours.indexOf(selection.at);
  const at = hours[index];
  function choose(next: number) {
    const hour = hours[next];
    if (hour !== undefined) selectEdition({...selection,at:hour});
  }
  useEffect(() => {
    // Each hour gets its full time on screen, counted from the moment it arrives.
    if (!playing || !current) return;
    if (index >= hours.length - 1) { setPlaying(false); return; }
    const timer = window.setTimeout(() => {
      const next = hours[index + 1];
      if (next !== undefined) selectEdition({at:next,span:selection.span});
    }, 2400);
    return () => clearTimeout(timer);
  }, [playing,current,index,hours,selection.span,selectEdition]);
  useEffect(() => {
    const hide = () => { if (document.hidden) setPlaying(false); };
    const navigated = () => setPlaying(false);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("popstate",navigated);
    return () => {
      document.removeEventListener("visibilitychange",hide);
      window.removeEventListener("popstate",navigated);
    };
  }, []);
  function toggle() {
    if (playing) setPlaying(false);
    else {
      if (index < 0 || index === hours.length-1) choose(0);
      setPlaying(true);
    }
  }
  return {playing,setPlaying,toggle,choose,index,at,selection,selectEdition,hours,hourlyCounts,shownNow};
}

export function Timeline({playback, onPlay}: {playback:ReturnType<typeof useDayPlayback>; onPlay:()=>void}) {
  const {playing,setPlaying,toggle,choose,index,at,selection,selectEdition,hours,hourlyCounts,shownNow} = playback;
  if (!hours.length) return <p role="status">{copy.noHours}</p>;
  const formatted = at === undefined || !shownNow ? copy.outsideDay :
    collectionRange(selection,lastDataTime(shownNow),hours[0]);
  const peak = Math.max(1,...hourlyCounts);
  return <section className={styles.timeline} aria-label={copy.time}>
    <div className={styles.timeHead}><strong>{formatted}</strong>
      <button type="button" disabled={selection.at === null && selection.span === 24} onClick={() => {
        setPlaying(false); selectEdition({at:null,span:24});
      }}>{SAVED_DAY ? copy.day : copy.latest}</button></div>
    <div className={styles.chartCaption}>{copy.reportsPerHour}
      {index >= 0 && <span>{(hourlyCounts[index] ?? 0).toLocaleString()} {copy.selectedHour}</span>}
    </div>
    <div className={styles.track}>
      <div className={styles.histogram} aria-hidden="true">
        {hours.map((hour,i) => <i key={hour} style={{height:Math.max(4,Math.round(100*(hourlyCounts[i] ?? 0)/peak)) + "%"}}
          data-in-window={at !== undefined && hour <= at && hour > at-selection.span*HOUR || undefined} />)}
      </div>
      <input type="range" min={0} max={Math.max(0,hours.length-1)} value={Math.max(0,index)}
        aria-label={copy.replayHour} aria-valuetext={formatted} disabled={hours.length<2}
        onChange={event => { setPlaying(false); choose(Number(event.target.value)); }} />
    </div>
    <div className={styles.timeActions}>
      <button type="button" aria-label={copy.previousHour} disabled={index <= 0}
        onClick={() => {setPlaying(false); choose(index-1);}}>‹</button>
      <button type="button" disabled={hours.length<2} onClick={() => {
        toggle();
        if (!playing) onPlay();
      }}>{playing ? copy.pause : copy.replay}</button>
      <button type="button" aria-label={copy.nextHour} disabled={index >= hours.length-1}
        onClick={() => {setPlaying(false); choose(index+1);}}>›</button>
      <select aria-label={copy.duration} value={selection.span}
        onChange={event => { setPlaying(false); selectEdition({...selection,span:Number(event.target.value) as WindowSpan}); }}>
        {spans.map(([span,label]) => <option key={span} value={span}>{label}</option>)}
      </select>
    </div>
    <p className={styles.timeHelp}>{copy.collectedHelp}</p>
  </section>;
}
