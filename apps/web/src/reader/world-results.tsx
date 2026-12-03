import {directionOf,langByIndex,readerStrings as copy} from "@globalens/ui";
import {useEffect,useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {nearbyCity} from "../globe/places";
import {HOUR} from "./edition";
import {searchWorld,type WorldHit} from "./world-search";
import {selectTopic} from "./use-topic";
import styles from "./tools.module.css";

export function WorldResults({root,query,done}:{root:string;query:string;done:()=>void}) {
  const [rows,setRows] = useState<WorldHit[] | null>(null);
  const [failed,setFailed] = useState(false);
  const {coverage,goToPlace,selectLanguage} = useGlobeStage();
  useEffect(() => {
    const abort = new AbortController();
    setRows(null); setFailed(false);
    searchWorld(root,query,AbortSignal.any([abort.signal,AbortSignal.timeout(12_000)]))
      .then(result => {if (!abort.signal.aborted) setRows(result);})
      .catch(() => {if (!abort.signal.aborted) setFailed(true);});
    return () => abort.abort();
  },[root,query]);
  if (failed || !rows?.length) return <p role="status">{failed ? copy.worldError : rows ? copy.worldEmpty : copy.searching}</p>;
  return <ul className={styles.world}>{rows.map(row => {
    const lang = langByIndex(row.language)?.tag ?? "und";
    const dir = directionOf(lang);
    const destination = nearbyCity(row.longitude,row.latitude)?.name ?? [
      Math.abs(row.latitude).toFixed(1) + (row.latitude < 0 ? "° S" : "° N"),
      Math.abs(row.longitude).toFixed(1) + (row.longitude < 0 ? "° W" : "° E"),
    ].join(", ");
    const title = dir === "auto" ? <bdi>{row.title}</bdi> : row.title;
    return <li key={row.iv + "/" + row.key}>
      {row.url ? <a href={row.url} lang={lang} dir={dir} target="_blank" rel="noopener noreferrer">{title}</a> :
        <span lang={lang} dir={dir}>{title}</span>}
      {row.gloss && <p lang="en" dir="ltr">{row.gloss.text} <small>{row.gloss.rough ? copy.roughMt : copy.mt}</small></p>}
      <div><bdi>{row.outlet}</bdi><button type="button" onClick={() => {
        selectTopic(""); selectLanguage(null);
        coverage.selectEdition({at:Math.floor(row.iv/4)*HOUR,span:1});
        goToPlace(row.longitude,row.latitude,{iv:row.iv,key:row.key}); done();
      }}>{copy.locate} · <bdi>{destination}</bdi></button></div>
    </li>;
  })}</ul>;
}
