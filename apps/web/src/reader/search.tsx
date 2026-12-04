import {readerStrings as copy, strings} from "@globalens/ui";
import {useEffect, useMemo, useRef, useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {dismissWorldSearch, type WorldSearchReturn} from "./world-history";
import {WorldResults} from "./world-results";
import {nearbyCity, searchPlaces} from "../globe/places";
import {cleanTopic} from "./topic";
import {selectTopic, useTopic} from "./use-topic";
import styles from "./tools.module.css";

export function Search({done,resume}: {done:()=>void; resume:WorldSearchReturn | null}) {
  const {goToPlace,setDetent,peeking,coverage,language} = useGlobeStage();
  const field = useRef<HTMLInputElement>(null);
  const locationRequest = useRef(0);
  const [locationStatus,setLocationStatus] = useState<"idle" | "pending" | "unavailable" | "noCity">("idle");
  useEffect(() => () => {locationRequest.current++;}, []);
  useEffect(() => {if (!resume) field.current?.focus();}, [resume]);
  const [position,setPosition] = useState(resume);
  const [world,setWorld] = useState(cleanTopic(resume?.query ?? ""));
  const ref = position ? "reader-search/v1/" + position.edition + "/" : coverage.shownNow?.search;
  const searchRoot = ref && coverage.windowData ? new URL(ref,coverage.windowData.base).href : null;
  const topic = useTopic();
  const [query,setQuery] = useState(resume?.query ?? topic);
  const text = cleanTopic(query);
  const places = useMemo(() => searchPlaces(text), [text]);
  function choosePlace(place: {longitude:number;latitude:number}) {
    goToPlace(place.longitude,place.latitude); done();
  }
  function locateCity() {
    const request = ++locationRequest.current;
    const active = () => request === locationRequest.current && field.current?.closest("dialog")?.open;
    const unavailable = () => {if (active()) setLocationStatus("unavailable");};
    setLocationStatus("pending");
    try {
      if (!navigator.geolocation) {unavailable(); return;}
      navigator.geolocation.getCurrentPosition(({coords}) => {
        if (!active()) return;
        const city = nearbyCity(coords.longitude,coords.latitude);
        if (city) choosePlace(city);
        else setLocationStatus("noCity");
      },unavailable,{timeout:8_000});
    } catch {
      unavailable();
    }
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
      value={query} onChange={event => {
        locationRequest.current++;
        setLocationStatus("idle");
        dismissWorldSearch();setPosition(null);setQuery(event.target.value);setWorld("");
      }} placeholder={copy.placeholder} />
    {!text ? <>
      <p>{copy.searchHint}</p>
      <button type="button" aria-describedby="nearest-city-help" disabled={locationStatus === "pending"}
        onClick={locateCity}>{copy.nearestCity}</button>
      <p id="nearest-city-help">{copy.nearestCityHelp}</p>
      <div role="status">{locationStatus === "pending" ? copy.locatingCity : locationStatus === "unavailable" ?
        copy.locationUnavailable : locationStatus === "noCity" ? copy.noNearbyCity : ""}</div>
    </> : <>
      {places.length > 0 && <><h3>{copy.places}</h3><ul className={styles.places}>{places.map((place) =>
        <li key={place.name + place.longitude}><button type="button" onClick={() => choosePlace(place)}><bdi>{place.name}</bdi><span aria-hidden="true">↗</span></button></li>)}</ul></>}
      <h3>{copy.topic}</h3>
      <button type="submit" className={styles.findTopic}>{copy.topicHere} · <bdi>{text}</bdi></button>
      {searchRoot && <><button type="button" onClick={() => setWorld(text)}>{copy.searchWorld}{language !== null && <> · {strings.controls.allLanguages}</>}</button>
        {world && <section aria-label={copy.worldwide}><h3>{copy.worldwide}</h3>
          <WorldResults key={searchRoot + world} root={searchRoot} query={world} input={query} position={position} done={done}/></section>}</>}
    </>}
  </form>;
}
