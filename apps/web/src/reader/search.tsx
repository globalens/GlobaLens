import {readerStrings as copy} from "@globalens/ui";
import {useEffect, useMemo, useRef, useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {searchPlaces} from "../globe/places";
import {cleanTopic} from "./topic";
import {selectTopic, useTopic} from "./use-topic";
import styles from "./tools.module.css";

export function Search({done}: {done:()=>void}) {
  const {goToPlace,setDetent,peeking} = useGlobeStage();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {field.current?.focus();}, []);
  const topic = useTopic();
  const [query,setQuery] = useState(topic);
  const text = cleanTopic(query);
  const places = useMemo(() => searchPlaces(text), [text]);
  function findTopic() {
    if (!text) return;
    selectTopic(text);
    if (peeking) setDetent("half");
    done();
  }
  return <form onSubmit={event => {event.preventDefault(); findTopic();}}>
    <input ref={field} className={styles.search} aria-label={copy.searchTitle} type="search" autoComplete="off" maxLength={96}
      value={query} onChange={event => setQuery(event.target.value)} placeholder={copy.placeholder} />
    {!text ? <p>{copy.searchHint}</p> : <>
      <h3>{copy.places}</h3>
      {places.length ? <ul className={styles.places}>{places.map((place) =>
        <li key={place.name + place.longitude}><button type="button" onClick={() => {
          selectTopic(""); goToPlace(place.longitude,place.latitude); done();
        }}><bdi>{place.name}</bdi><span aria-hidden="true">↗</span></button></li>)}</ul> : <p>{copy.noPlaces}</p>}
      <h3>{copy.topic}</h3>
      <button type="submit" className={styles.findTopic}>{copy.topicHere} · <bdi>{text}</bdi></button>
    </>}
  </form>;
}
