import {readerStrings as copy, strings} from "@globalens/ui";
import {useEffect, useMemo, useRef, useState, type KeyboardEvent} from "react";
import {SEARCH_FOLDER} from "../data/now";
import {useGlobeStage} from "../globe/provider";
import {destinationOf} from "../globe/picked-place";
import {dismissWorldSearch, type WorldSearchReturn} from "./world-history";
import {WorldResults} from "./world-results";
import {enterGoesTo, nearbyCity, nearestPlace, searchPlaces, type Place, type PlaceNames, type Regions, type Towns} from "../globe/places";
import {allPlaceNames, placeNames, placeRegions, placeTowns} from "./place-names";
import {cleanTopic} from "./topic";
import {selectTopic, useTopic} from "./use-topic";
import styles from "./tools.module.css";

/** How long Enter waits for the place files. After that it goes on with the names it has. */
const ENTER_WAIT_MS = 10_000;

export function Search({done,resume}: {done:()=>void; resume:WorldSearchReturn | null}) {
  const {goToPlace,setDetent,peeking,coverage,language} = useGlobeStage();
  const field = useRef<HTMLInputElement>(null);
  const locationRequest = useRef(0);
  const [locationStatus,setLocationStatus] = useState<"idle" | "pending" | "unavailable" | "noCity">("idle");
  useEffect(() => () => {locationRequest.current++;}, []);
  // The words that are searched already are selected, so typing replaces them.
  useEffect(() => {if (!resume) {field.current?.focus(); field.current?.select();}}, [resume]);
  const [position,setPosition] = useState(resume);
  const ref = position ? SEARCH_FOLDER + position.edition + "/" : coverage.shownNow?.search;
  const searchRoot = ref && coverage.windowData ? new URL(ref,coverage.windowData.base).href : null;
  const topic = useTopic();
  const [query,setQuery] = useState(resume?.query ?? topic);
  const [world,setWorld] = useState(cleanTopic(resume?.query ?? ""));
  const text = cleanTopic(query);
  const [names,setNames] = useState<PlaceNames | null>(null);
  const [towns,setTowns] = useState<Towns | null>(null);
  const [regions,setRegions] = useState<Regions | null>(null);
  // The text for which every list has arrived, or failed. Only then is it known that nothing matches.
  const [settled,setSettled] = useState<string | null>(null);
  const [waiting,setWaiting] = useState<string | null>(null);
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
    const failed = () => {/* What has arrived still works. */};
    // A slow file for one script must not replace the names of the script typed since.
    const show = (known: PlaceNames) => {
      // The cities are a small file and answer first. They must not replace the full list.
      if (latest.current === text) setNames(shown => !known.towns && shown?.towns && shown.cities === known.cities ? shown : known);
    };
    placeNames(text)?.then(show, failed);
    const every = [placeTowns().then(setTowns), placeRegions().then(setRegions), allPlaceNames(text)?.then(show)];
    void Promise.allSettled(every).then(() => {if (latest.current === text) setSettled(text);});
    return () => {latest.current = "";};
  }, [text]);
  const places = useMemo(() => searchPlaces(text,names,towns,regions), [text,names,towns,regions]);
  // Enter never uses a guess. It waits for the other places, one of which may be what was typed.
  const guess = useMemo(() => !places.length && names && settled === text ? nearestPlace(text,regions) : null, [places,text,names,regions,settled]);
  const destination = enterGoesTo(places);
  function choosePlace(place: Place) {
    goToPlace(place.longitude,place.latitude,destinationOf(place)); done();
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
  /** Enter does what the box says, which can be before every list is there to say it. */
  async function submit() {
    if (!text) return;
    // "kiev" and Enter can arrive before the other spellings do. The choices below work meanwhile.
    setWaiting(text);
    const late = new Promise<null>(resolve => window.setTimeout(resolve,ENTER_WAIT_MS,null));
    const inTime = <T,>(file: Promise<T> | null) => Promise.race([file?.catch(() => null) ?? null,late]);
    // The states' list also knows which words are a direction, such as 东方, and no place.
    const [known, states] = await Promise.all([inTime(placeNames(text)), inTime(placeRegions())]);
    let place = enterGoesTo(searchPlaces(text,known ?? names,towns,states ?? regions));
    // A country or a city comes before every town of its name, so only other words wait for the towns.
    if (!place || place.radiusKm) {
      const [all, every] = await Promise.all([inTime(placeTowns()), inTime(allPlaceNames(text))]);
      place = enterGoesTo(searchPlaces(text,every ?? known ?? names,all ?? towns,states ?? regions));
    }
    if (latest.current !== text) return;
    setWaiting(null);
    if (place) choosePlace(place);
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
