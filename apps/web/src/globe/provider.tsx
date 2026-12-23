"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { SEARCH_RADIUS_KM } from "./geometry";
import { forgetPress, GLOBE_LATITUDE, pickGlobe } from "./first-paint";
import styles from "./stage.module.css";
import type { CameraSample } from "./camera";
import type { BasemapMode } from "@globalens/basemap";
import type { LensCap } from "@globalens/lens/cap";

import { useNowFeed } from "../data/use-now";
import { dropCamera, flushCamera, readView, replaceView, withCamera, withLanguage } from "./view-state";
import { nearestNewsPoint } from "./news-point";
import type { StoryId, UnloadedStory } from "./story-point";
import {linkedRegion, pickedPlace, staysAt, withRegion, type PickedPlace} from "./picked-place";
import {areaOf, dismissPickedPlace, enterPin, keepPickedPlace, leavePin, pinnedFrom, pinStep, pushPlace, sameArea, type WorldSearchReturn} from "../reader/world-history";
import {selectTopic} from "../reader/use-topic";
import {storyId as sharedStory, withReaderState} from "../reader/share";
import type { mountMap } from "./interactive-map";
import { useCoverage, vectorsFor } from "./coverage";
import type { RankedTitle, TitleEntry } from "../lens/query";
import type { AreaCode } from "../lens/areas";

export type WebGLStatus = "pending" | "ready" | "lost" | "unavailable";
export type Detent = "peek" | "half" | "full";
type StoryRequest = {id: StoryId | UnloadedStory; keepCamera: boolean};
type NewspaperPosition = {detent: Detent; restorePosition: () => void};
type NewspaperPin = NewspaperPosition & {id: StoryId};

function restoreNewspaperScroll(panel: HTMLElement, list: HTMLElement) {
  // On short screens with large text the entire panel scrolls. Otherwise only its body does.
  const panelTop = panel.scrollTop, listTop = list.scrollTop;
  return () => {
    panel.scrollTop = panelTop;
    list.scrollTop = listTop;
  };
}

function newspaperPin(id: StoryId, detent: Detent, button: HTMLButtonElement): NewspaperPin | null {
  const panel = button.closest<HTMLElement>("#reader-headlines");
  const list = button.closest<HTMLElement>('[role="group"]');
  if (!panel || !list) return null;
  const restoreScroll = restoreNewspaperScroll(panel, list);
  return {id, detent, restorePosition() {
    restoreScroll();
    if (button.isConnected) button.focus({preventScroll:true});
    else panel.querySelector<HTMLElement>(isPhone() ? "header button" : "header select")?.focus({preventScroll:true});
  }};
}

export interface TopicPage {
  topic: string;
  entries: readonly TitleEntry[];
  language: number | null;
  cap: LensCap;
  rows: readonly RankedTitle[];
  stories: number;
}

export interface GlobeStageApi {
  topicPage: TopicPage | null;
  setTopicPage(page: TopicPage | null): void;
  /** Centre for the static Lens until a shared or published location is available. */
  view: { lon: number; lat: number };
  opening: {longitude: number; latitude: number} | null;
  attachMap(map: ReturnType<typeof mountMap> | null): void;
  /** `name` is what the search called the place. The page keeps it until the globe moves away.
   * `region` has the ring that holds a whole state or province, and `radiusKm` is another one than usual. */
  goToPlace(longitude: number, latitude: number, to?: {name?: string | undefined; region?: PickedPlace["region"]; radiusKm?: number; /** A headline to show there. The time stays, and so does the subject, or it becomes `topic`. */
    story?: UnloadedStory; topic?: string; source?: WorldSearchReturn}): void;
  picked: PickedPlace | null;
  /** A shared link names a state, and its name is being looked up. */
  naming: boolean;
  /** The view, language and hour a first visit opens with. */
  goHome(): void;
  requestedStory: StoryRequest | null;
  clearStoryRequest(): void;
  highlightStory(story: StoryId | null): void;
  answerStory(story: StoryId): boolean;
  showStoryOnMap(story: StoryId, button: HTMLButtonElement): void;
  /** Goes to the place of a headline of the worldwide list. Back returns to the list. */
  showListed(story: UnloadedStory): void;
  newspaperPinOpen: boolean;
  /** The pin was asked for in the worldwide list, whose button has gone. */
  pinFromList: boolean;
  returnToNewspaper(): boolean;
  /** A light was pressed, and its pin comes next. */
  stepToLight(story: StoryId): void;
  /** Back closed the pin of this headline. The list puts the keyboard on it. */
  returnedTo: string | null;
  clearReturn(): void;
  navigationRevision: number;
  pickedStory: StoryId | null;
  setPickedStory(story: StoryId | null): void;
  webgl: WebGLStatus;
  setWebGL(status: WebGLStatus): void;
  settled: CameraSample | null;
  moving: boolean;
  /** On the way to a chosen place, which the newspaper already shows. */
  flying: boolean;
  setFlying(flying: boolean): void;
  onCamera(sample: CameraSample, moving: boolean): void;
  mapMode: BasemapMode;
  setMapMode(mode: BasemapMode): void;
  feed: ReturnType<typeof useNowFeed>;
  coverage: ReturnType<typeof useCoverage>;
  language: number | null;
  selectLanguage(language: number | null): void;
  shared: [number, number] | null;
  sharedRadiusKm: number | null;
  place: string | null;
  setPlace(name: string | null): void;
  areaCodes: readonly AreaCode[];
  setAreaCodes(codes: readonly AreaCode[]): void;
  /** Where the renderer mounts the WebGL canvas. */
  webglContainer: HTMLDivElement | null;
  setWebglContainer(element: HTMLDivElement | null): void;
  detent: Detent;
  reading: boolean;
  peeking: boolean;
  setDetent(detent: Detent): void;
  suspendNewspaper(): (() => Detent | undefined) | undefined;
}

const GlobeContext = createContext<GlobeStageApi | null>(null);

export function useGlobeStage(): GlobeStageApi {
  const api = useContext(GlobeContext);
  if (!api) throw new Error("useGlobeStage: outside the globe layout");
  return api;
}

function firstPaintLongitude(): number {
  const recorded = Number(document.documentElement.dataset["globeLon"]);
  return Number.isFinite(recorded) && document.documentElement.dataset["globeLon"] !== undefined
    ? recorded
    : pickGlobe(new Date().getTimezoneOffset()).lon;
}

const phoneQuery = "(max-width:559px), (max-width:767px) and (min-height:501px), (max-width:767px) and (orientation:portrait)";
const isPhone = () => window.matchMedia(phoneQuery).matches;
const serverPhone = () => false;
function subscribePhone(notify: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

export function GlobeProvider({ children }: { children: ReactNode }) {
  const map = useRef<ReturnType<typeof mountMap> | null>(null);
  const lastSettled = useRef<CameraSample | null>(null);
  const [detent, setDrawer] = useState<Detent>("peek");
  // The place chosen in the search, and the last view that still counts as being there.
  const chosen = useRef<{place: PickedPlace; view: {longitude:number; latitude:number; radiusKm:number}} | null>(null);
  const [picked, setPicked] = useState<PickedPlace | null>(null);
  const choose = useCallback((place: PickedPlace | null, center: readonly [number, number] | null, radiusKm: number | null) => {
    const view = center && radiusKm !== null ? {longitude:center[0], latitude:center[1], radiusKm} : null;
    chosen.current = place && view && staysAt(place, view, view) ? {place, view} : null;
    setPicked(chosen.current?.place ?? null);
  }, []);
  const [naming, setNaming] = useState(false);
  // Counts the views that were asked for, so that a name that arrives late never lands on the next one.
  const asked = useRef(0);
  const nameRegion = useCallback((code: string | null) => {
    const request = ++asked.current;
    setNaming(!!code);
    if (!code) return;
    void Promise.all([import("../reader/place-names").then(({placeRegions}) => placeRegions()), import("./places")]).then(([regions, {regionByCode}]) => {
      if (asked.current !== request) return;
      const region = regionByCode(code, regions), {center, radiusKm} = readView(new URL(location.href));
      if (region) choose({name:region.name, longitude:region.longitude, latitude:region.latitude, region:{radiusKm:region.radiusKm, code}}, center, radiusKm);
      if (chosen.current) keepPickedPlace(chosen.current.place);
      else dismissPickedPlace();
    }).catch(() => {/* Without the list the heading says what the map says. */}).finally(() => {
      if (asked.current === request) setNaming(false);
    });
  }, [choose]);
  const [topicPage, setTopicPage] = useState<TopicPage | null>(null);
  // The pin that belongs to the current history entry of a phone.
  const step = useRef<string | null>(null);
  // Back and Forward put the pin away as well, but it stays in its entry.
  const traversing = useRef(false);
  const [returnedTo, setReturnedTo] = useState<string | null>(null);
  const clearReturn = useCallback(() => setReturnedTo(null), []);
  const drawerRevision = useRef(0);
  const setDetent = useCallback((next: Detent) => {
    drawerRevision.current++;
    setDrawer(next);
  }, []);
  const [navigationRevision, setNavigationRevision] = useState(0);
  const [shared, setShared] = useState<[number, number] | null>(null);
  const [sharedRadiusKm, setSharedRadiusKm] = useState<number | null>(null);
  const [requestedStory, requestStory] = useState<StoryRequest | null>(null);
  const clearStoryRequest = useCallback(() => requestStory(null), []);
  const [language, setLanguage] = useState<number | null>(null);
  const selectLanguage = useCallback((next: number | null) => {
    setLanguage(next);
    replaceView(url => {
      if (lastSettled.current) withCamera(url, lastSettled.current);
      withLanguage(url, next);
    });
  }, []);
  useEffect(() => {
    const restore = () => {
      const url = new URL(location.href);
      const view = readView(url);
      const story = sharedStory(url);
      setLanguage(view.language);
      requestStory(story ? {id:story, keepCamera:view.radiusKm !== null} : null);
      setShared(view.center);
      setSharedRadiusKm(view.radiusKm);
      const place = pickedPlace(history.state);
      choose(place, view.center, view.radiusKm);
      nameRegion(place ? null : linkedRegion(url));
      const drawer = url.searchParams.get("drawer");
      setDetent(drawer === "half" || drawer === "full" ? drawer : "peek");
    };
    restore();
    step.current = pinStep(history.state)?.story ?? null;
    const navigate = () => {
      const left = step.current, pin = pinStep(history.state);
      step.current = pin?.story ?? null;
      traversing.current = true;
      dropCamera();
      forgetPress(document);
      // The map answers at once with the new view, which must not count as leaving the old place.
      chosen.current = null;
      // Clear the outgoing pin and apply the camera before requesting the destination story.
      map.current?.restoreHistory();
      setNavigationRevision(revision => revision + 1);
      restore();
      // The list is made anew. A pin that waits for a topic's list must not take the old one for it.
      setTopicPage(null);
      traversing.current = false;
      if (pin) setPinFromList(true);
      setReturnedTo(!pin && pinnedFrom(history.state) === left ? left : null);
    };
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [setDetent, choose, nameRegion]);
  const feed = useNowFeed();
  const now = feed.data.phase === "ready" ? feed.data.now : feed.data.phase === "failed" ? feed.data.lastGood : null;
  const coverage = useCoverage(now);
  const [place, setPlace] = useState<string | null>(null);
  const [areaCodes, storeAreaCodes] = useState<readonly AreaCode[]>([]);
  const setAreaCodes = useCallback((next: readonly AreaCode[]) => {
    storeAreaCodes(old => old.length === next.length && old.every((area, i) =>
      area.kind === next[i]?.kind && area.code === next[i]?.code && area.name === next[i]?.name) ? old : next);
  }, []);
  const [lon, setLon] = useState(0);
  const [opening, setOpening] = useState<{longitude:number;latitude:number} | null>(null);
  const attachMap = useCallback((next: ReturnType<typeof mountMap> | null) => { map.current = next; }, []);
  const [pickedStory, storePickedStory] = useState<StoryId | null>(null);
  const [pinFromList, setPinFromList] = useState(false);
  const [pinOrigin, setPinOrigin] = useState<NewspaperPin | null>(null);
  const returning = useRef<NewspaperPosition | null>(null);
  const suspendNewspaper = useCallback(() => {
    const panel = document.getElementById("reader-headlines");
    const list = panel?.querySelector<HTMLElement>(':scope > [role="group"]');
    if (!panel || !list) return;
    const restorePosition = restoreNewspaperScroll(panel, list);
    setDetent("peek");
    const revision = drawerRevision.current;
    return () => {
      // A reading action or history traversal after the temporary collapse takes precedence.
      if (drawerRevision.current !== revision) return;
      returning.current = {detent, restorePosition};
      setDetent(detent);
      return detent;
    };
  }, [detent, setDetent]);
  const setPickedStory = useCallback((story: StoryId | null) => {
    if (!story && !traversing.current && pinStep(history.state)) {
      leavePin();
      step.current = null;
    }
    storePickedStory(story);
    setPinOrigin(origin => story && origin?.id.iv === story.iv && origin.id.key === story.key ? origin : null);
  }, []);
  const goToPlace = useCallback((longitude: number, latitude: number, {name, region, story, topic, source, radiusKm = region?.radiusKm ?? SEARCH_RADIUS_KM}: Parameters<GlobeStageApi["goToPlace"]>[2] = {}) => {
    // A place search is a new destination. Preserve the outgoing view before clearing its
    // topic or changing editions. Ordinary camera movement continues to replace this entry.
    replaceView(url => withReaderState(url, detent, pickedStory ?? requestedStory?.id ?? null));
    const next = new URL(location.href);
    const saved = readView(next);
    if (saved.center?.[0] !== Number(longitude.toFixed(5)) ||
        saved.center[1] !== Number(latitude.toFixed(5)) || saved.radiusKm !== radiusKm) {
      withCamera(next, {longitude, latitude, zoom:5, radiusKm});
    }
    const subject = story ? topic ?? next.searchParams.get("q") ?? "" : "";
    if (subject) next.searchParams.set("q", subject);
    else next.searchParams.delete("q");
    // The pin is on the map, which a full drawer of a phone covers. Back opens the drawer again.
    const drawer = story && source?.inList && isPhone() ? "peek" : detent;
    withReaderState(next, drawer, story ?? null);
    // The worldwide list is in all languages.
    const foreign = !!story && language !== null && story.lang !== language;
    if (foreign) withLanguage(next, null);
    const place = name ? {name, longitude, latitude, ...(region && {region})} : null;
    withRegion(next, place?.region?.code);
    nameRegion(null);
    pushPlace(next, source, place);
    setPinFromList(!!story && !!source?.inList);
    if (drawer !== detent) setDetent(drawer);
    choose(place, [longitude, latitude], radiusKm);

    selectTopic(subject);
    if (foreign) setLanguage(null);
    requestStory(story ? {id:story, keepCamera:false} : null);
    setNavigationRevision(revision => revision + 1);
    setShared([longitude, latitude]);
    setSharedRadiusKm(radiusKm);
    map.current?.goToPlace();
  }, [detent, setDetent, pickedStory, requestedStory, language, choose, nameRegion]);
  const search = coverage.shownNow?.search;
  const showListed = useCallback((story: UnloadedStory) => {
    goToPlace(story.place.longitude, story.place.latitude, {story, source:{query:new URL(location.href).searchParams.get("q") ?? "",
      story:story.iv + "." + story.key, edition:search?.split("/")[2] ?? "", top:0, inList:true}});
  }, [goToPlace, search]);
  const goHome = useCallback(() => {
    replaceView(url => withReaderState(url, detent, pickedStory ?? requestedStory?.id ?? null));
    pushPlace(new URL("/", location.href), undefined, null);
    // Everything that Back and Forward restore from the address now starts afresh from the bare one.
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [detent, pickedStory, requestedStory]);
  const highlightStory = useCallback((id: StoryId | null) => map.current?.highlightStory(id), []);
  const answerStory = useCallback((id: StoryId) => map.current?.answerStory(id) ?? false, []);
  useEffect(() => {
    const entries = coverage.windowData?.entries;
    if (opening || !entries?.length || readView(new URL(location.href)).center) return;
    let active = true;
    void import("./places").then(({zoneAnchor}) => {
      if (!active || readView(new URL(location.href)).center) return;
      const anchor = zoneAnchor(Intl.DateTimeFormat().resolvedOptions().timeZone, firstPaintLongitude());
      const nearest = nearestNewsPoint(entries.map(entry => ({ vectors:vectorsFor(entry), languages:entry.data.points.lang })), anchor, language);
      if (nearest) setOpening(nearest);
    });
    return () => { active = false; };
  }, [coverage.windowData, language, opening, navigationRevision]);
  const [webgl, setWebGLState] = useState<WebGLStatus>("pending");
  const [webglContainer, setWebglContainer] = useState<HTMLDivElement | null>(null);
  const stepToPin = useCallback((id: StoryId, light: boolean) => {
    const story = id.iv + "." + id.key, open = pinStep(history.state);
    if (light && open?.story === story) return;
    replaceView(url => withReaderState(url, detent, open ? null : pickedStory ?? requestedStory?.id ?? null));
    const next = new URL(location.href);
    if (lastSettled.current) withCamera(next, lastSettled.current);
    withReaderState(next, light ? detent : "peek", id);
    enterPin(next, {story, area:areaOf(next.search), light});
    step.current = story;
  }, [detent, pickedStory, requestedStory]);
  const stepToLight = useCallback((id: StoryId) => { if (isPhone()) stepToPin(id, true); }, [stepToPin]);
  const showStoryOnMap = useCallback((id: StoryId, button: HTMLButtonElement) => {
    // This headline is already inside the Lens, so pin it in the current view.
    const origin = newspaperPin(id, detent, button);
    if (!map.current?.showStory(id, true)) return;
    setPinOrigin(origin);
    if (!origin || !isPhone()) return;
    stepToPin(id, false);
    setDetent("peek");
  }, [detent, setDetent, stepToPin]);
  const returnToNewspaper = useCallback(() => {
    const pin = pinStep(history.state);
    if (pin) flushCamera();
    // A pressed light may have moved the globe. Then this is a place to stay at, and only the pin goes.
    if (pin && (!pin.light || sameArea(pin.area, areaOf(location.search)))) {
      traversing.current = true;
      history.back();
      return !pin.light;
    }
    if (pin || !pinOrigin) return false;
    returning.current = pinOrigin;
    setDetent(pinOrigin.detent);
    setPinOrigin(null);
    return true;
  }, [pinOrigin, setDetent]);
  useLayoutEffect(() => {
    const position = returning.current;
    if (position && detent === position.detent) {
      returning.current = null;
      position.restorePosition();
    }
  }, [detent, pinOrigin]);
  const phone = useSyncExternalStore(subscribePhone, isPhone, serverPhone);
  const reading = phone && detent === "full";
  const [settled, setSettled] = useState<CameraSample | null>(null);
  const [moving, setMoving] = useState(false);
  const [flying, setFlying] = useState(false);
  const [mapMode, setMapMode] = useState<BasemapMode>("full");
  const onCamera = useCallback((next: CameraSample, moving: boolean) => {
    const changed = (old: CameraSample | null) => old?.latitude === next.latitude && old.longitude === next.longitude &&
      old.radiusKm === next.radiusKm && old.zoom === next.zoom ? old : next;
    setMoving(moving);
    if (!moving) {
      lastSettled.current = next;
      setSettled(changed);
      const at = chosen.current;
      if (at && staysAt(at.place, at.view, next)) at.view = next;
      else if (at) {
        chosen.current = null;
        setPicked(null);
        dismissPickedPlace();
      }
    }
  }, []);

  useEffect(() => {
    setLon(firstPaintLongitude());
  }, []);

  const api = useMemo<GlobeStageApi>(
    () => ({ topicPage, setTopicPage, view: { lon: opening?.longitude ?? lon, lat: opening?.latitude ?? GLOBE_LATITUDE }, opening, attachMap, goToPlace, picked, naming, goHome, requestedStory, clearStoryRequest, navigationRevision, highlightStory, answerStory, showStoryOnMap, showListed, newspaperPinOpen: !!pinOrigin, pinFromList, returnToNewspaper, stepToLight, returnedTo, clearReturn, pickedStory, setPickedStory, webgl, setWebGL: setWebGLState, webglContainer, setWebglContainer,
      detent, setDetent, suspendNewspaper, reading, peeking: phone && detent === "peek", settled, moving, flying, setFlying, onCamera, mapMode, setMapMode, feed, coverage, areaCodes, setAreaCodes, place, setPlace, language, selectLanguage, shared, sharedRadiusKm }),
    [topicPage, lon, opening, attachMap, goToPlace, picked, naming, goHome, requestedStory, clearStoryRequest, navigationRevision, highlightStory, answerStory, showStoryOnMap, showListed, pinOrigin, pinFromList, returnToNewspaper, stepToLight, returnedTo, clearReturn, pickedStory, setPickedStory, webgl, webglContainer, detent, setDetent, suspendNewspaper, reading, phone, settled, moving, flying, onCamera, mapMode, feed, coverage, areaCodes, setAreaCodes, place, language, selectLanguage, shared, sharedRadiusKm],
  );

  return (
    <GlobeContext.Provider value={api}>
      <div className={styles.app} data-webgl={webgl} data-detent={detent}>
        {children}
      </div>
    </GlobeContext.Provider>
  );
}
