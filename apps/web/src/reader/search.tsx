import {readerStrings as copy} from "@globalens/ui";
import {useEffect, useMemo, useRef, useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {WorldResults} from "./world-results";
import {searchPlaces} from "../globe/places";
import {cleanTopic} from "./topic";
import {selectTopic, useTopic} from "./use-topic";
import styles from "./tools.module.css";

export function Search({done}: {done:()=>void}) {
  const {goToPlace,setDetent,peeking,coverage} = useGlobeStage();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {field.current?.focus();}, []);
  const [world,setWorld] = useState("");
  const ref = coverage.shownNow?.search;
  const searchRoot = ref && coverage.windowData ? new URL(ref,coverage.windowData.base).href : null;
  const topic = useTopic();
  const [query,setQuery] = useState(topic);
  const text = cleanTopic(query);
  const places = useMemo(() => searchPlaces(text), [text]);
  function choosePlace(place: {longitude:number;latitude:number}) {
    selectTopic(""); goToPlace(place.longitude,place.latitude); done();
  }
  function findTopic() {
    if (!text) return;
    selectTopic(text);
    if (peeking) setDetent("half");
    done();
  }
  return <form onSubmit={event => {event.preventDefault(); findTopic();}}>
    <input ref={field} className={styles.search} aria-label={copy.searchTitle} type="search" autoComplete="off" maxLength={96}
      onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing && places[0]) {
          event.preventDefault(); choosePlace(places[0]);
        }
      }}
      value={query} onChange={event => {setQuery(event.target.value);setWorld("");}} placeholder={copy.placeholder} />
    {!text ? <p>{copy.searchHint}</p> : <>
      <h3>{copy.places}</h3>
      {places.length ? <ul className={styles.places}>{places.map((place) =>
        <li key={place.name + place.longitude}><button type="button" onClick={() => choosePlace(place)}><bdi>{place.name}</bdi><span aria-hidden="true">↗</span></button></li>)}</ul> : <p>{copy.noPlaces}</p>}
      <h3>{copy.topic}</h3>
      <button type="submit" className={styles.findTopic}>{copy.topicHere} · <bdi>{text}</bdi></button>
      {searchRoot && <><button type="button" onClick={() => setWorld(text)}>{copy.searchWorld}</button>
        {world && <section aria-label={copy.worldwide}><h3>{copy.worldwide}</h3>
          <WorldResults root={searchRoot} query={world} done={done}/></section>}</>}
    </>}
  </form>;
}
