import {directionOf,langByIndex,readerStrings as copy} from "@globalens/ui";
import {useEffect,useRef,useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {nearbyCity} from "../globe/places";
import {storyCollectionHour} from "./edition";
import type {WorldSearchReturn} from "./world-history";
import {searchWorld,type WorldHit} from "./world-search";
import styles from "./tools.module.css";

// Keep only the list the reader last left. Older entries can replay the same immutable index.
let lastExplored:{root:string;query:string;rows:WorldHit[]} | null = null;
const utcHour = new Intl.DateTimeFormat(undefined,{
  year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"UTC",
});

const localHour = new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});

export function WorldResults({root,query,input,position,done}:{
  root:string;query:string;input:string;position:WorldSearchReturn | null;done:()=>void;
}) {
  const [rows,setRows] = useState<WorldHit[] | null>(null);
  const [failed,setFailed] = useState(false);
  const selected = useRef<HTMLButtonElement>(null);
  const {goToPlace} = useGlobeStage();
  useEffect(() => {
    if (position && lastExplored?.root === root && lastExplored.query === query) {
      setRows(lastExplored.rows);
      return;
    }
    const abort = new AbortController();
    setRows(null); setFailed(false);
    searchWorld(root,query,AbortSignal.any([abort.signal,AbortSignal.timeout(12_000)]))
      .then(result => {if (!abort.signal.aborted) setRows(result);})
      .catch(() => {if (!abort.signal.aborted) setFailed(true);});
    return () => abort.abort();
  },[root,query,position]);
  useEffect(() => {
    const button = selected.current;
    const dialog = button?.closest("dialog");
    if (!rows || !position || !button || !dialog) return;
    button.focus({preventScroll:true});
    dialog.scrollTop = position.top;
  },[rows,position]);
  if (failed || !rows?.length) return <p role="status">{failed ? copy.worldError : rows ? copy.worldEmpty : copy.searching}</p>;
  return <ul className={styles.world}>{rows.map(row => {
    const lang = langByIndex(row.language)?.tag ?? "und";
    const dir = directionOf(lang);
    const destination = nearbyCity(row.longitude,row.latitude)?.name ?? [
      Math.abs(row.latitude).toFixed(1) + (row.latitude < 0 ? "° S" : "° N"),
      Math.abs(row.longitude).toFixed(1) + (row.longitude < 0 ? "° W" : "° E"),
    ].join(", ");
    const title = dir === "auto" ? <bdi>{row.title}</bdi> : row.title;
    const story = row.iv + "." + row.key;
    const hour = new Date(storyCollectionHour(row.iv));
    return <li key={story}>
      {row.url ? <a href={row.url} lang={lang} dir={dir} target="_blank" rel="noopener noreferrer">{title}</a> :
        <span lang={lang} dir={dir}>{title}</span>}
      {row.gloss && <p lang="en" dir="ltr">{row.gloss.text} <small>{row.gloss.rough ? copy.roughMt : copy.mt}</small></p>}
      <small><bdi>{row.outlet}</bdi></small>
      <button type="button" ref={story === position?.story ? selected : undefined}
        onClick={event => {
        lastExplored = {root,query,rows};
        const edition = root.split("/").at(-2) ?? "";
        const top = event.currentTarget.closest("dialog")?.scrollTop ?? 0;
        goToPlace(row.longitude,row.latitude,{iv:row.iv,key:row.key},{query:input,story,edition,top}); done();
      }}>{copy.locate} · <bdi>{destination}</bdi>
        <time dateTime={hour.toISOString()}>{hour.getTimezoneOffset() !== 0 && <>{localHour.format(hour)} · </>}{utcHour.format(hour)} UTC</time>
      </button>
    </li>;
  })}</ul>;
}
