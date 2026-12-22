import {EnglishLine,headlineLanguage,directionOf,langByIndex,interpolate,readerStrings as copy,strings} from "@globalens/ui";
import {useEffect,useRef,useState,type ReactNode,type Ref} from "react";
import {useGlobeStage} from "../globe/provider";
import {readableKm} from "../globe/geometry";
import {NEAR_KM,nearestCity} from "../globe/places";
import {storyCollectionHour} from "./edition";
import type {WorldSearchReturn} from "./world-history";
import {groupWorldHits,searchWorld,type WorldHit} from "./world-search";
import styles from "./tools.module.css";

// Keep only the list the reader last left. Older entries can replay the same immutable index.
let lastExplored:{root:string;query:string;groups:WorldHit[][]} | null = null;
const localHour = new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
const story = (row:WorldHit) => row.iv + "." + row.key;

function WorldResult({row, focus, replay}: {
  row:WorldHit; focus:Ref<HTMLButtonElement>; replay:(row:WorldHit, button:HTMLButtonElement)=>void;
}) {
  const lang = headlineLanguage(row.title, langByIndex(row.language)?.tag ?? "und");
  const dir = directionOf(lang);
  const city = nearestCity(row.longitude,row.latitude);
  const destination = city.km <= NEAR_KM ? copy.nearbyReplay + " " + city.name
    : strings.globe.farPlace.replace("{distance}",readableKm(city.km)).replace("{place}",city.name);
  const title = dir === "auto" || lang.startsWith("und-") ? <bdi>{row.title}</bdi> : row.title;
  const hour = new Date(storyCollectionHour(row.iv));
  const iso = hour.toISOString();
  const utc = iso.slice(0,16).replace("T"," ") + " UTC";
  return <>
    {row.url ? <a href={row.url} lang={lang} dir={dir} target="_blank" rel="noopener noreferrer">{title}</a> :
      <span lang={lang} dir={dir}>{title}</span>}
    <EnglishLine title={row.title} lang={lang} gloss={row.gloss} />
    <small><bdi>{row.outlet}</bdi></small>
    <button type="button" ref={focus} onClick={event => replay(row,event.currentTarget)}>
      {copy.locate} · <bdi>{destination}</bdi>
      <time dateTime={iso} title={utc}>{localHour.format(hour)}<span className="visually-hidden"> · {utc}</span></time>
    </button>
  </>;
}

export function WorldResults({root,query,input,position,done}:{
  root:string;query:string;input:string;position:WorldSearchReturn | null;done:()=>void;
}) {
  const [groups,setGroups] = useState<WorldHit[][] | null>(null);
  const [failed,setFailed] = useState(false);
  const selected = useRef<HTMLButtonElement>(null);
  const {goToPlace} = useGlobeStage();
  useEffect(() => {
    if (position && lastExplored?.root === root && lastExplored.query === query) {
      setGroups(lastExplored.groups);
      return;
    }
    const abort = new AbortController();
    setGroups(null); setFailed(false);
    searchWorld(root,query,AbortSignal.any([abort.signal,AbortSignal.timeout(12_000)]))
      .then(result => {if (!abort.signal.aborted) setGroups(groupWorldHits(result));})
      .catch(() => {if (!abort.signal.aborted) setFailed(true);});
    return () => abort.abort();
  },[root,query,position]);
  useEffect(() => {
    const button = selected.current;
    const dialog = button?.closest("dialog");
    if (!groups || !position || !button || !dialog) return;
    button.focus({preventScroll:true});
    dialog.scrollTop = position.top;
  },[groups,position]);
  if (failed || !groups?.length) return <p role="status">{failed ? copy.worldError : groups
    ? interpolate<ReactNode>(copy.worldEmpty,{topic:<bdi key="topic">{query}</bdi>}) : copy.searching}</p>;
  const results = groups;
  function replay(row:WorldHit, button:HTMLButtonElement) {
    lastExplored = {root,query,groups:results};
    const edition = root.split("/").at(-2) ?? "";
    const dialog = button.closest("dialog");
    const open = [...(dialog?.querySelectorAll("details[open][data-world-group]") ?? [])]
      .map(details => details.getAttribute("data-world-group") ?? "");
    goToPlace(row.longitude,row.latitude,{iv:row.iv,key:row.key},
      {query:input,story:story(row),edition,top:dialog?.scrollTop ?? 0,open});
    done();
  }
  function headline(row:WorldHit) {
    return <WorldResult row={row} replay={replay} focus={story(row) === position?.story ? selected : null}/>;
  }
  return <ul className={styles.world}>{results.map(([lead,...copies]) => {
    if (!lead) return null;
    const id = story(lead);
    return <li key={id}>{headline(lead)}
      {copies.length > 0 && <details data-world-group={id} open={position?.open?.includes(id) || copies.some(row => story(row) === position?.story)}>
        <summary>{copies.length === 1 ? copy.moreCopy : copy.moreCopies.replace("{count}",String(copies.length))}</summary>
        <ul>{copies.map(row => <li key={story(row)}>{headline(row)}</li>)}</ul>
      </details>}
    </li>;
  })}</ul>;
}
