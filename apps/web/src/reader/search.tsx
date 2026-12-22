import {readerStrings as copy, strings} from "@globalens/ui";
import {useEffect, useMemo, useRef, useState, type KeyboardEvent} from "react";
import {useGlobeStage} from "../globe/provider";
import {dismissWorldSearch, type WorldSearchReturn} from "./world-history";
import {WorldResults} from "./world-results";
import {nearbyCity, nearestPlace, searchPlaces, type PlaceNames} from "../globe/places";
import {placeNames} from "./place-names";
import {cleanTopic} from "./topic";
import {selectTopic, useTopic} from "./use-topic";
import styles from "./tools.module.css";

export function Search({done,resume,worldwide=false}: {done:()=>void; resume:WorldSearchReturn | null; worldwide?:boolean}) {
  const {goToPlace,setDetent,peeking,coverage,language} = useGlobeStage();
  const field = useRef<HTMLInputElement>(null);
  const locationRequest = useRef(0);
  const [locationStatus,setLocationStatus] = useState<"idle" | "pending" | "unavailable" | "noCity">("idle");
  useEffect(() => () => {locationRequest.current++;}, []);
  useEffect(() => {if (!resume) field.current?.focus();}, [resume]);
  const [position,setPosition] = useState(resume);
  const ref = position ? "reader-search/v1/" + position.edition + "/" : coverage.shownNow?.search;
  const searchRoot = ref && coverage.windowData ? new URL(ref,coverage.windowData.base).href : null;
  const topic = useTopic();
  const [query,setQuery] = useState(resume?.query ?? topic);
  const [world,setWorld] = useState(cleanTopic(resume?.query ?? (worldwide ? topic : "")));
  const text = cleanTopic(query);
  const [names,setNames] = useState<PlaceNames | null>(null);
  const [waiting,setWaiting] = useState<string | null>(null);
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
    placeNames(text)?.then(setNames, () => {/* The English names still work. */});
    return () => {latest.current = "";};
  }, [text]);
  const places = useMemo(() => searchPlaces(text,names), [text,names]);
  // Enter never uses a guess. It waits for the other spellings, one of which may be what was typed.
  const guess = useMemo(() => !places.length && names ? nearestPlace(text,names) : null, [places,text,names]);
  const destination = places[0]?.exact ? places[0] : null;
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
  /** Enter goes to a place only when the text is a whole name of it. Other words search the headlines. */
  async function submit() {
    if (!text) return;
    let known = names;
    // "kiev" and Enter can arrive before the other spellings do. There is no time limit: a slow phone
    // would search headlines for a place it was about to find. The choices below work meanwhile.
    setWaiting(text);
    try {
      known = await placeNames(text) ?? names;
    } catch { /* The English names still work. */ }
    if (latest.current !== text) return;
    setWaiting(null);
    const [first] = searchPlaces(text,known);
    if (first?.exact) choosePlace(first);
    else findTopic();
  }
  function moveFocus(event: KeyboardEvent<HTMLFormElement>) {
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || event.nativeEvent.isComposing) return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("input[type=search],[data-option]")];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? undefined : stops[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) {event.preventDefault(); next.focus();}
  }
  const enter = <kbd className={styles.enter} title={copy.enterKey} aria-hidden="true">↵</kbd>;
  const placeList = places.length > 0 && <><h3>{copy.places}</h3><ul className={styles.places}>{places.map(place =>
    <li key={place.name + place.longitude}><button type="button" data-option onClick={() => choosePlace(place)}>
      <bdi>{place.name}</bdi>{place === destination ? enter : <span aria-hidden="true">↗</span>}</button></li>)}</ul></>;
  const guessed = guess && <><h3>{copy.didYouMean}</h3><ul className={styles.places}><li><button type="button" data-option
    onClick={() => choosePlace(guess)}><bdi>{guess.name}</bdi><span aria-hidden="true">↗</span></button></li></ul></>;
  const headlines = <><h3>{copy.topic}</h3>
    <button type="button" data-option className={styles.findTopic} onClick={findTopic}>{copy.topicHere} · <bdi>{text}</bdi>{!destination && enter}</button>
    {searchRoot && <button type="button" data-option className={styles.findTopic} onClick={() => setWorld(text)}>{copy.searchWorld}{language !== null && <> · {strings.controls.allLanguages}</>}</button>}</>;
  return <form onSubmit={event => {event.preventDefault(); void submit();}} onKeyDown={moveFocus}>
    <input ref={field} className={styles.search} aria-label={copy.searchTitle} type="search" autoComplete="off" maxLength={96}
      aria-describedby={text ? "enter-does" : undefined} enterKeyHint={destination ? "go" : "search"}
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
      <p id="enter-does" hidden>{destination ? copy.enterPlace.replace("{place}",destination.name) : copy.enterTopic}</p>
      <div role="status">{waiting === text && copy.checkingNames}</div>
      {destination ? <>{placeList}{headlines}</> : <>{headlines}{placeList}{guessed}</>}
      {searchRoot && world && <section aria-label={copy.worldwide}><h3>{copy.worldwide}</h3>
        <WorldResults key={searchRoot + world} root={searchRoot} query={world} input={query} position={position} done={done}/></section>}
    </>}
  </form>;
}
