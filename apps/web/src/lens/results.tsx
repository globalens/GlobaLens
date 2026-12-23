"use client";

import { containsRow, type LensCap } from "@globalens/lens/cap";
import { EnglishLinesNote, headlineLanguage, interpolate, isKnownForeign, langByIndex, ListRow, strings, readerStrings } from "@globalens/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import {collectionRange,countCollectionRange,latestEdition,zoneSuffix} from "../reader/edition";
import {pageZone} from "../data/zone";
import { dayFetch, DayLimit } from "../data/day-limit";
import {lastDataTime} from "../data/now";
import { openSearch, selectTopic, useTopic } from "../reader/use-topic";
import { isCollected, reportedAt, useWorld, worldCopies } from "../reader/use-world";
import type { Listed } from "../reader/world-search";
import { useSuggestion } from "../reader/use-suggestion";
import { destinationOf } from "../globe/picked-place";
import { dismissWorldSearch, worldSearchReturn } from "../reader/world-history";
import { coordinatesAt, nearestNewsPoint, newsTown, type Coordinates } from "../globe/news-point";
import { EARTH_RADIUS_KM, readableKm, SEARCH_RADIUS_KM } from "../globe/geometry";
import { distanceKm, NEAR_KM, NEARBY_KM, nearbyCity, nearestCity, reachOf } from "../globe/places";
import { findStoryPoint } from "../globe/story-point";
import { useSettleMoment } from "../globe/settle-moment";
import { useGlobeStage } from "../globe/provider";
import { LensQuery, type LensPage, type RankedTitle, type TitleEntry } from "./query";
import { searchIndex } from "../reader/search-index";
import { TopicQuery } from "./topic-query";
import { areaGroups, type AreaCode } from "./areas";
import { SpatialReader } from "./spatial-reader";
import { TitleCache } from "./title-cache";
import { savedPages, useListPlace } from "./list-place";
import { countNewer, useHeld, useReading } from "./hold-entries";
import { finishRows, prepareRows } from "./row-motion";
import styles from "./results.module.css";

export interface LensResultsProps<T extends TitleEntry> {
  base: string;
  entries: readonly T[];
  vectorsFor: (entry: T) => Float32Array;
  cap: LensCap | null;
  moving: boolean;
  language?: number | null;
  limited: boolean;
  sharedEntryCount?: number | undefined;
  onCopiesOpen?: (() => void) | undefined;
  areaCodes: readonly AreaCode[];
}

/** The languages this browser asks for. A headline in one of them needs no label. */
const spoken = typeof navigator === "undefined" ? [] : navigator.languages.map(tag => tag.split("-")[0] ?? tag);

interface Selection {
  query: LensQuery | TopicQuery;
  /** Reads the hours of titles themselves, for when the index of the day does not load. */
  instead?: () => LensQuery;
  abort: AbortController;
  busy: boolean;
  /** How many pages have been read, and how many the reader had before. */
  pages: number;
  before: number;
}

/** The middle of the ring and its size on the ground. */
function groundOf({center:[x,y,z], chordSquared}: LensCap) {
  return {longitude:Math.atan2(y,x)*180/Math.PI, latitude:Math.atan2(z,Math.hypot(x,y))*180/Math.PI,
    radiusKm:2*EARTH_RADIUS_KM*Math.asin(Math.min(1, Math.sqrt(chordSquared)/2))};
}

/** Where a report is, in words, and how far that is from the middle of the ring. */
function wayTo({longitude, latitude}: Coordinates, anchor: Coordinates) {
  const city = nearestCity(longitude, latitude);
  return {name:city.km <= NEARBY_KM ? city.name : (city.km <= NEAR_KM ? strings.globe.nearPlace.replace("Near", "near")
      : strings.globe.farPlace.replace("{distance}", readableKm(city.km))).replace("{place}", city.name),
    // One distance is enough: from here, or from the only city it can be described by.
    away:city.km <= NEAR_KM ? ", " + strings.headlines.away.replace("{distance}",
      readableKm(distanceKm(anchor.longitude, anchor.latitude, longitude, latitude))) : ""};
}

function focusHeadline(event: KeyboardEvent<HTMLUListElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>(":scope > li > a[href]")];
  const i = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (i < 0) return;
  const next = links[i + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

function ResultsPage<T extends TitleEntry>({base, entries, cap, vectorsFor, moving, limited, language, area, cache, spatial, onCopiesOpen, sharedEntryCount, section, place = null, onEverything}:
  Omit<LensResultsProps<T>, "areaCodes"> & {area?: AreaCode; cache: TitleCache; spatial: SpatialReader; section: RefObject<HTMLElement | null>; place?: string | null;
    /** Whether every headline of the whole day with the words is listed. */ onEverything?: (everything: boolean) => void}) {
  const {topicPage,answerStory,flying,setTopicPage,highlightStory,pickedStory,showStoryOnMap,replayListed,goToPlace,webgl,coverage,picked,returnedTo,clearReturn} = useGlobeStage();
  const topic = useTopic();
  // The index holds the whole day. Another hour is read from its own titles.
  const {at, span} = coverage.windowData?.selection ?? coverage.selection;
  const wholeDay = at === null && span === 24;
  const search = topic ? coverage.shownNow?.search : undefined;
  const index = search ? new URL(search, base).href : null;
  const active = useRef<Selection | null>(null);
  const [page, setPage] = useState<LensPage & Listed & {pages: number} | null>(null);
  const display = useMemo(() => (page?.rows ?? []).filter(row =>
    language == null || row.lang === language), [page, language]);
  const [status, setStatus] = useState<"busy" | "ready" | "error" | "limit">("busy");
  const [clock, setClock] = useState(0);
  const [retry, setRetry] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  // Headlines can arrive before the globe does. The moment belongs to its arrival.
  const atRest = webgl === "ready" && !moving && !flying;
  useSettleMoment(list, area || topic || !atRest ? null : topicPage, answerStory);
  const displayed = useRef<RankedTitle[]>([]);
  // The view and the data that the rows on the page belong to. Another hour of the same view keeps
  // them until it has its own.
  const shown = useRef<{cap: LensCap | null; entries: readonly T[]} | null>(null);
  const motion = useRef<{positions: Map<Element, number>; signal: AbortSignal; hold: boolean} | null>(null);
  const older = useRef<HTMLButtonElement>(null);
  const goOn = useRef<number | null>(null);
  useLayoutEffect(() => {
    displayed.current = display;
    if (goOn.current !== null) {
      const added = list.current?.children[goOn.current] ?? list.current?.lastElementChild;
      added?.querySelector("a")?.focus({preventScroll:true});
      goOn.current = null;
    }
    if (motion.current) {
      finishRows(list.current, motion.current.positions, motion.current.signal, motion.current.hold);
      motion.current = null;
    }
  }, [display]);

  async function advance(selection: Selection) {
    const {abort:{signal}} = selection;
    if (selection.busy || signal.aborted) return;
    selection.busy = true;
    setStatus("busy");
    const hold = shown.current?.cap === cap && displayed.current.length > 0;
    async function show(next: LensPage) {
      // An incomplete first batch has no current rows yet. Clear another view's rows as
      // soon as that result arrives; keep motion only when there is a replacement ranking.
      const positions = next.more && !next.rows.length ? null :
        await prepareRows(list.current, displayed.current, next.rows, signal, hold);
      if (signal.aborted) return;
      motion.current = positions ? {positions, signal, hold} : null;
      shown.current = {cap, entries};
      // The last page takes the button away. The keyboard goes on at the first headline that came with it.
      if (!next.more && older.current?.matches(":focus-visible")) goOn.current = displayed.current.length;
      const {query} = selection;
      setPage({...next, pages:selection.pages, has:row => query.has(row)});
      if (!area && cap) setTopicPage({topic, entries, language:language ?? null, cap, rows:next.rows, stories:selection.query.loadedStories});
      setClock(Date.now());
      setStatus("ready");
    }
    let next: LensPage | null = null;
    try {
      // A list the reader comes back to shows when it is as long as before, so nothing moves under them.
      // A replayed hour may need several reads before its first headline.
      do {
        next = await selection.query.next(signal).catch((error: unknown) => {
          if (signal.aborted || selection.pages || !selection.instead) throw error;
          selection.query = selection.instead();
          return selection.query.next(signal);
        });
        selection.pages++;
      } while (next.more && (selection.pages < selection.before || (hold && !next.rows.length)));
      if (!signal.aborted) await show(next);
    } catch (error) {
      // The pages that did come back are there to read.
      if (!signal.aborted && next && !displayed.current.length) await show(next);
      if (!signal.aborted) {
        if (topic && !area) { setPage(null); setTopicPage(null); }
        setStatus(error instanceof DayLimit ? "limit" : "error");
      }
    } finally {
      selection.busy = false;
    }
  }

  useEffect(() => {
    // Words that were nowhere in the last ring are most likely not in this one either. Their sentence
    // stays until it is known, so it is not said again at every turn of the globe.
    if (topic && !area) { if (shown.current?.cap !== cap) setPage(old => old && !old.rows.length ? old : null); setTopicPage(null); }
    if (!cap || moving) return;
    const abort = new AbortController();
    try {
      const titles = () => new LensQuery(base, entries, cap, vectorsFor, dayFetch, area, language, cache, topic, spatial, sharedEntryCount);
      const selection: Selection = { ...(index && wholeDay ? {query:new TopicQuery(searchIndex(index), topic, cap, area, language ?? null), instead:titles} : {query:titles()}), abort, busy: false,
        // New data starts a new list, also for a reader who had asked for older headlines.
        pages: 0, before: shown.current && shown.current.entries !== entries ? 1 : savedPages(place) };
      active.current = selection;
      void advance(selection);
    } catch {
      setStatus("error");
    }
    return () => {
      abort.abort();
      active.current = null;
      if (!area) setTopicPage(null);
    };
  }, [base, cap, entries, moving, vectorsFor, retry, area, language, cache, topic, spatial, sharedEntryCount, index, wholeDay]);

  useListPlace(section, list, display, place, page?.pages ?? 1);

  const none = page?.rows.length === 0 && status !== "error" && status !== "limit";
  const noTopic = none && !!topic && !area;
  const empty = noTopic || (none && !moving && status === "ready");
  // Words that no headline in the ring has are looked up in the whole day. They got here by Enter, a
  // press or a link, never by typing. The index holds every language.
  const [attempt, setAttempt] = useState(0);
  // A ring's own list that is at its end goes on with the rest of the world.
  const listed = topic && !area && display.length > 0 && !page?.more ? page : null;
  const worldRoot = noTopic || listed ? index : null;
  const world = useWorld(worldRoot, topic, attempt, listed);
  const worldRows = world && world !== "failed" ? world.groups : [];
  // The index holds every headline that the map shows, so nothing is left to look for.
  const nowhere = noTopic && !!world && world !== "failed" && !world.groups.length;
  const suggestion = useSuggestion(topic, nowhere);
  const everything = !!world && world !== "failed" && !world.more;
  useLayoutEffect(() => {
    onEverything?.(everything);
    return () => onEverything?.(false);
  }, [everything, onEverything]);
  const worldEnd = useRef<HTMLDivElement>(null);
  const worldList = useRef<HTMLUListElement>(null);
  // The button for another try goes away with what it brought. The keyboard goes on there.
  const tried = useRef(false);
  useLayoutEffect(() => {
    if (!tried.current || !world) return;
    tried.current = false;
    if (world !== "failed") (worldList.current?.querySelector("a") ?? worldEnd.current?.querySelector("button"))?.focus({preventScroll:true});
  }, [world]);
  useEffect(() => {
    // Back from another hour's headline to the one that was opened.
    const saved = worldSearchReturn(history.state);
    if (area || !(worldRows.length || topic && display.length) || !saved?.inList) return;
    const opened = (row: {iv: number; key: number}) => row.iv + "." + row.key === saved.story;
    // It can be one of the world's, which come after the ring's own.
    if (worldRoot && !world && !display.some(opened)) return;
    // The list shows for an instant before the globe turns back, and again when the globe rests.
    const rest = window.setTimeout(() => {
      const item = worldList.current?.children[worldRows.findIndex(group => group.some(opened))] ?? list.current?.children[display.findIndex(opened)];
      dismissWorldSearch();
      // The list's own place was found again already.
      item?.querySelector("a")?.focus({preventScroll:item.parentElement === list.current});
    }, 200);
    return () => window.clearTimeout(rest);
  }, [world, display]);
  useEffect(() => {
    // Back from a headline's pin. The list has found its own place again, and the keyboard goes on there.
    if (area || !returnedTo || !display.length) return;
    const rest = window.setTimeout(() => {
      const item = list.current?.children[display.findIndex(row => row.iv + "." + row.key === returnedTo)];
      if (document.activeElement === document.body) (item?.querySelector<HTMLElement>("[data-show-on-map]") ?? item?.querySelector("a"))?.focus({preventScroll:true});
      clearReturn();
    }, 200);
    return () => window.clearTimeout(rest);
  }, [returnedTo, display]);
  const nearby = useMemo(() => {
    if (!empty || !cap || area) return null;
    const anchor = groundOf(cap);
    // The ring can hold news without holding the topic. Then the topic goes, and the view stays.
    if (topic && entries.some(entry => {
      const vectors = vectorsFor(entry), languages = entry.data.points.lang;
      return languages.some((lang, row) => (language == null || lang === language) && containsRow(cap, vectors, row));
    })) return {here:picked?.name.split(", ")[0] ?? nearbyCity(anchor.longitude, anchor.latitude, reachOf(anchor.radiusKm))?.city ?? null};
    const point = nearestNewsPoint(entries.map(entry => ({vectors:vectorsFor(entry), languages:entry.data.points.lang})),
      anchor, language ?? null, cap);
    return point && {...point, ...wayTo(point, anchor)};
  }, [empty, cap, area, entries, vectorsFor, language, topic, picked]);
  // A handful of reports is not what someone turned the globe for.
  const town = useMemo(() => {
    if (!cap || area || topic || moving) return null;
    const found = newsTown(entries.slice(0, sharedEntryCount).map(entry => ({vectors:vectorsFor(entry), languages:entry.data.points.lang})), cap, language ?? null);
    const anchor = groundOf(cap);
    return found && {...found, ...wayTo(found, anchor), radiusKm:Math.min(anchor.radiusKm, SEARCH_RADIUS_KM)};
  }, [cap, area, topic, moving, entries, sharedEntryCount, vectorsFor, language]);

  // A row names its place only where the heading does not already.
  const places = useMemo(() => {
    if (area || !cap) return [];
    const middle = groundOf(cap);
    const here = nearbyCity(middle.longitude, middle.latitude, reachOf(middle.radiusKm))?.name;
    return display.map(row => {
      const point = findStoryPoint(entries, row);
      const found = point ? coordinatesAt(vectorsFor(point.entry), point.row) : row.place;
      if (!found) return undefined;
      const {longitude, latitude} = found;
      const city = nearestCity(longitude, latitude);
      // A city outside a small ring is not where its headlines are.
      if (city.km <= NEARBY_KM && distanceKm(middle.longitude, middle.latitude, city.longitude, city.latitude) > middle.radiusKm) return undefined;
      if (city.km <= NEARBY_KM) return city.name === here ? undefined : city.city;
      // Too small for the list of cities. Next to the heading's own place it needs no words.
      if (row.distanceKm === undefined || row.distanceKm <= NEARBY_KM) return undefined;
      return city.km <= NEAR_KM ? readerStrings.placeNear.replace("{city}", city.city)
        : readerStrings.placeAway.replace("{distance}", readableKm(row.distanceKm));
    });
  }, [display, entries, vectorsFor, cap, area]);

  /** What "Show on map" does. A topic's list reaches back over the whole day, and a phone holds only
   * part of its hours: a headline from another one opens with that hour. */
  function mapButton(row: RankedTitle) {
    if (area || webgl !== "ready") return undefined;
    if (!topic || findStoryPoint(entries, row)) return (button: HTMLButtonElement) => showStoryOnMap(row, button);
    const {iv, key, place} = row;
    return place && (() => replayListed({iv, key, place}));
  }

  // Said once. It is as true of a later story that names the place itself.
  const firstMention = display.findIndex(row => !row.namesPlace);
  const copy = strings.headlines;
  const newest = !!world && world !== "failed" && world.more;
  const again = (world === "failed" || (attempt > 0 && index && !world)) && <div className={styles.actions}><button type="button" className={styles.first} aria-disabled={!world}
    onClick={() => { if (world) { tried.current = true; setAttempt(n => n + 1); } }}>{readerStrings.searchWorld}</button></div>;
  return (
    <div className={styles.results} aria-busy={moving || status === "busy"}>
      {!area && display.some(row => !row.gloss && isKnownForeign(langByIndex(row.lang)?.tag ?? "")) &&
        <EnglishLinesNote className={styles.english} />}
      {/* At its end the ring has listed all it has, and what the world adds is not on the map. */}
      {topic && !area && display.length > 0 && webgl === "ready" && <p className={styles.topicScope}>{listed ? readerStrings.topicScopeRing : readerStrings.topicScope}</p>}
      {town && display.length > 0 && <div className={styles.actions}><p>{copy.few}</p>
        <button type="button" onClick={() => goToPlace(town.longitude, town.latitude, {radiusKm:town.radiusKm})}>
          {interpolate<ReactNode>(copy.town, {place:<bdi key="place">{town.name}</bdi>})} · {copy.townReports.replace("{count}", town.reports.toLocaleString())}{town.away}
        </button></div>}
      {display.length > 0 && (
        <ul ref={list} className={styles.rows} onKeyDown={focusHeadline}>
          {display.map((row,index) => (
            <ListRow key={row.hash} title={row.title} href={row.url ?? ""} outlet={row.outlet}
              lang={headlineLanguage(row.title, langByIndex(row.lang)?.tag ?? "und")} at={reportedAt(row)} collected={isCollected(row)} now={clock} timeZone={pageZone()}
              lead={!area && index === 0 && !!row.namesPlace} place={places[index]} readerLanguages={spoken}
              mentionLabel={!area && index === firstMention} selected={pickedStory?.iv === row.iv && pickedStory.key === row.key}
              gloss={row.gloss} languages={row.languages.map(n => langByIndex(n)?.endonym ?? "—")}
              onHighlight={area || webgl !== "ready" ? undefined : active => highlightStory(active ? row : null)}
              distanceKm={row.distanceKm}
              mapPending={!area && webgl === "pending"}
              onMap={mapButton(row)} onCopiesOpen={onCopiesOpen}
              copies={row.copies ? { copies: row.copies, outlets: row.outlets, byOutlet: row.byOutlet } : undefined} />
          ))}
        </ul>
      )}
      {!moving && status === "limit" && <p role="status">{strings.globe.dayLimit}</p>}
      {!moving && status === "error" && (
        <div className={styles.actions}>
          <span role="status">{display.length ? copy.failedShowing : copy.failed}</span>
          <button type="button" onClick={() => {
            if (active.current) void advance(active.current);
            else setRetry(n => n + 1);
          }}>{strings.states.retry}</button>
        </div>
      )}
      {!moving && status === "busy" && !noTopic && <p role="status">{display.length ? copy.updating : copy.loading}</p>}
      {page && empty && (noTopic ? <>
        {/* One sentence says what happened. It is said when the worldwide search is over, so only once. */}
        <p role="status" className={styles.none}>{index && !world ? readerStrings.searchingWorld : <>
          {interpolate<ReactNode>(worldRows.length ? (!wholeDay ? readerStrings.worldInsteadDay : page.more ? readerStrings.worldInsteadYet : readerStrings.worldInstead)
            : nowhere ? world.more ? readerStrings.worldEmptyYet : readerStrings.worldEmpty : page.more ? readerStrings.noTopicYet : readerStrings.noTopic,
          {topic:<bdi key="topic">{topic}</bdi>})}
          {worldRows.length > 0 && newest && " " + readerStrings.worldNewest}
          {worldRows.length > 0 && language != null && " " + readerStrings.worldLanguages}
          {world === "failed" && " " + readerStrings.worldError}</>}</p>
        {again}
        {nowhere && <div ref={worldEnd} className={styles.actions}>
          {suggestion && <button type="button" className={styles.first} onClick={() => goToPlace(suggestion.longitude, suggestion.latitude, destinationOf(suggestion))}>
            {interpolate<ReactNode>(readerStrings.meantPlace, {place:<bdi key="place">{suggestion.name}</bdi>})}</button>}
          <button type="button" className={suggestion ? undefined : styles.first} onClick={openSearch}>{readerStrings.otherWord}</button></div>}
      </> : <p role="status" className={styles.none}>{page.more ? copy.continue : area ? copy.areaEmpty : limited ? copy.limitedEmpty : copy.empty}</p>
      )}
      {nearby && <div className={styles.actions}>{"here" in nearby ? <button type="button" onClick={() => selectTopic("")}>
        {nearby.here ? interpolate<ReactNode>(copy.allNear, {place:<bdi key="place">{nearby.here}</bdi>}) : copy.allHere}
      </button> : <button type="button" onClick={() => goToPlace(nearby.longitude, nearby.latitude)}>
        {topic ? copy.nearestWithoutTopic : copy.nearest} · <bdi>{nearby.name}</bdi>{nearby.away}
      </button>}</div>}
      {!moving && status !== "error" && page?.more && !nowhere && (
        <div className={styles.actions}>
          {/* A disabled button would lose the keyboard. This one waits, because one page loads at a time. */}
          <button ref={older} type="button" aria-disabled={status === "busy"} onClick={() => {
            if (active.current) void advance(active.current);
          }}>{copy.older}</button>
        </div>
      )}
      {listed && worldRoot && (worldRows.length ? <div className={styles.world}>
        <h3>{wholeDay ? readerStrings.worldMore : readerStrings.worldMoreDay}</h3>
        {(newest || language != null) && <p>{[newest && readerStrings.worldNewest, language != null && readerStrings.worldLanguages].filter(Boolean).join(" ")}</p>}
      </div> : world === "failed" ? <><p role="status">{readerStrings.worldError}</p>{again}</> : !world && <><p>{readerStrings.searchingMore}</p>{again}</>)}
      {worldRows.length > 0 && <ul ref={worldList} className={styles.rows} aria-label={readerStrings.worldwide} onKeyDown={focusHeadline}>
        {worldRows.map(group => {
          const [row] = group;
          if (!row) return null;
          const {place} = row, city = place && nearestCity(place.longitude, place.latitude);
          return <ListRow key={row.iv + "." + row.key} title={row.title} href={row.url ?? ""} outlet={row.outlet} gloss={row.gloss}
            lang={headlineLanguage(row.title, langByIndex(row.lang)?.tag ?? "und")} at={reportedAt(row)} collected={isCollected(row)} now={clock} timeZone={pageZone()}
            place={!city ? row.area : city.km <= NEARBY_KM ? city.name : city.km <= NEAR_KM ? readerStrings.placeNear.replace("{city}", city.name) : undefined}
            readerLanguages={spoken} copies={worldCopies(group)} onCopiesOpen={onCopiesOpen}
            onMap={place && (() => replayListed({iv:row.iv, key:row.key, place}))} />;
        })}
      </ul>}
    </div>
  );
}

export function LensResults<T extends TitleEntry & {stamps: readonly string[]}>({areaCodes, ...latest}: LensResultsProps<T>) {
  const topic = useTopic();
  const section = useRef<HTMLElement>(null);
  const reading = useReading(section);
  const {navigationRevision, coverage, topicPage, setTopicPage} = useGlobeStage();
  // While the next hour loads, the rows and their label still belong to the last one. The hour changes
  // together with its rows, so a reader partway down gets the hour they chose, not an offer of it.
  const selection = coverage.windowData?.selection ?? coverage.selection;
  const replaying = selection.at !== null || selection.span !== 24;
  const rangeLabel = replaying && coverage.shownNow
    ? collectionRange(selection,lastDataTime(coverage.shownNow),coverage.hours[0]) : "";
  const {base, entries, sharedEntryCount, limited, cap, language = null, vectorsFor} = latest;
  const arrived = useMemo(() => ({entries, sharedEntryCount, limited}), [entries, sharedEntryCount, limited]);
  const chosen = useMemo(() => [base, cap, language, topic, navigationRevision, selection, coverage.shownNow?.frozen],
    [base, cap, language, topic, navigationRevision, selection, coverage.shownNow?.frozen]);
  const {shown, waiting, show} = useHeld(arrived, chosen, reading);
  const view = {...latest, ...shown};
  const fresh = useMemo(() => waiting && cap ? countNewer(shown.entries, entries, cap, language, vectorsFor) : 0,
    [waiting, cap, shown, entries, language, vectorsFor]);
  // The map already draws the new data. Keep marking the topic headlines that are listed.
  useEffect(() => {
    if (waiting && topicPage?.entries === shown.entries) setTopicPage({...topicPage, entries});
  }, [waiting, topicPage, shown, entries, setTopicPage]);
  function showNew() {
    show();
    // All the way up: anywhere lower the browser holds the old headlines in place and the new ones land above.
    for (let box: HTMLElement | null = section.current; box; box = box.parentElement) box.scrollTop = 0;
    section.current?.focus({preventScroll:true});
  }
  const cache = useMemo(() => new TitleCache(view.base), [view.base]);
  const spatial = useMemo(() => new SpatialReader(), []);
  useEffect(() => () => spatial.close(), [spatial]);
  const areas = useMemo(() => areaGroups(view.entries, areaCodes, view.language,view.sharedEntryCount), [view.entries, areaCodes, view.language,view.sharedEntryCount]);
  // The index holds the reports of the countries and regions too. When all of its headlines are listed, they have no others.
  const [everything, setEverything] = useState(false);
  const groups = everything ? [] : areas;
  const countRange = useMemo(() => countCollectionRange(view.entries,view.sharedEntryCount), [view.entries,view.sharedEntryCount]);
  const [opened, setOpened] = useState<{cap: LensCap; language: number | null; group: AreaCode} | null>(null);
  const copy = strings.headlines;
  return (
    <section ref={section} tabIndex={-1} className={styles.section} aria-label={copy.list} data-language={view.language == null ? "all" : langByIndex(view.language)?.tag ?? "und"}>
      <div className={styles.offer} aria-live="polite">{fresh > 0 && <button type="button" onClick={showNew}>
        {topic ? copy.newerTopic : fresh === 1 ? copy.newerOne : copy.newer.replace("{count}", fresh.toLocaleString())} <span>{copy.showNewer}</span>
      </button>}</div>
      {(topic || replaying) && <div className={styles.filters}>
        {replaying && <button type="button" className={styles.topic} onClick={() => coverage.selectEdition(latestEdition)}
          aria-label={readerStrings.replayFilter + " · " + rangeLabel + ". " + readerStrings.resetReplay}>{readerStrings.replayFilter} · {rangeLabel.replace(zoneSuffix(), "")}<span className={styles.zone}>{zoneSuffix()}</span> <span aria-hidden="true">×</span></button>}
        {topic && <button type="button" className={styles.topic} onClick={() => selectTopic("")} aria-label={readerStrings.topic + " · " + topic + ". " + readerStrings.clearTopic}>
          {readerStrings.topic} · <bdi>{topic}</bdi> <span aria-hidden="true">×</span>
        </button>}
      </div>}
      <ResultsPage key={[view.language, topic, navigationRevision].join("/")} {...view} cache={cache} spatial={spatial} section={section}
        place={[view.language ?? "all", selection.at, selection.span, topic].join("/")} onEverything={setEverything} />
      {topic && groups.length > 0 && <p className={styles.broader}>{readerStrings.searchBroader}</p>}
      {!topic && groups.length > 0 && countRange && <p className={styles.broader}>{strings.countScope}, {countRange}</p>}
      {groups.map(group => {
        const key = group.kind + "/" + group.code;
        const expanded = opened !== null && opened.cap === view.cap && opened.language === (view.language ?? null) &&
          opened.group.kind === group.kind && opened.group.code === group.code;
        return (
          <div className={styles.group} key={key}>
            <button type="button" aria-expanded={expanded} disabled={view.moving} onClick={() => {
              if (view.cap) setOpened(expanded ? null : {cap:view.cap, language:view.language ?? null, group:{kind:group.kind, code:group.code, ...(group.name && {name:group.name})}});
            }}>
              <span>{group.kind === 1 ? copy.country : group.kind === 2 ? copy.state : copy.region}</span>
              <bdi>{group.name ?? group.code}</bdi>{!topic && <span>{group.count > 0 ? group.count.toLocaleString() : copy.olderGroup}</span>}
            </button>
            {expanded && <ResultsPage {...view} cache={cache} spatial={spatial} section={section} sharedEntryCount={group.count ? view.sharedEntryCount : view.entries.length} area={opened.group} />}
          </div>
        );
      })}
    </section>
  );
}
