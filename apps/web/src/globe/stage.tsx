"use client";

// The globe: the SVG first paint and, from task 13, the WebGL canvas above it.
import { readerStrings, strings } from "@globalens/ui";
import { createLensCap } from "@globalens/lens/cap";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dataPlaneBase } from "../data/base";
import { SITE_HOSTS } from "../data/hosts";
import { AboutMap } from "./about-map";
import type { CameraSample } from "./camera";
import type { CameraPhase, mountMap } from "./interactive-map";
import {Instrument, type InstrumentHandle} from "../lens/instrument";
import {areaGroups} from "../lens/areas";
import { sharedCenter } from "./shared-center";
import { hasWebGL2 } from "./webgl";
import { EARTH_RADIUS_KM, readableKm } from "./geometry";
import { formatCoordinates } from "./news-point";

import { FIRST_PAINT_IMG_ID, firstPaint, GLOBE_BASE, GLOBE_LATITUDE, pickGlobe, rememberPress } from "./first-paint";
import { useGlobeStage } from "./provider";
import styles from "./stage.module.css";

import {countCollectionRange, latestEdition, readEdition} from "../reader/edition";
import {frozenView} from "../reader/share";
import {useTopic} from "../reader/use-topic";
import type { StoryPoint } from "./story-point";
const MapStory = lazy(() => import("./map-story").then(module => ({default:module.MapStory})));

const noEntries = [] as const;
/** From here on the ground fills the map, and what stands on it needs a darker field behind it. */
const CLOSE_KM = 1800;

export function GlobeStage() {
  const { topicPage, areaCodes, moving, flying, setFlying, settled, shared, reading, setWebglContainer, webglContainer, setWebGL, webgl, onCamera: publishCamera, setMapMode, mapMode, coverage, setAreaCodes, setPlace, language, opening, attachMap, setPickedStory, requestedStory, clearStoryRequest, newspaperPinOpen, pinFromList, returnToNewspaper, replayListed, stepToLight } = useGlobeStage();
  // Only the map HUD and its credits need the camera during a drag. The Lens consumes
  // movement transitions and settled views, so its rows stay in place throughout the turn.
  const instrument = useRef<InstrumentHandle>(null);
  // null until the visitor first opens the panel, so nothing is announced on landing.
  const [timing, setTiming] = useState<boolean | null>(null);
  const toggleTiming = useCallback(() => setTiming(open => !open), []);
  const [camera, setCamera] = useState<CameraSample | null>(null);
  // The numbers wait for the globe to come to rest, and follow it from then on.
  const [arrived, setArrived] = useState(false);
  // On the way to a chosen place the newspaper already shows it, while the readout follows the ring.
  const onCamera = useCallback((next: CameraSample, phase: CameraPhase) => {
    instrument.current?.sample(next);
    setCamera(next);
    setFlying(phase === "flying");
    if (phase === "still") setArrived(true);
    if (phase !== "flying") publishCamera(next, phase === "turning");
  }, [publishCamera, setFlying]);
  const onDestination = useCallback((next: CameraSample) => {
    setFlying(true);
    publishCamera(next, false);
  }, [publishCamera, setFlying]);
  const windowData = coverage.windowData;
  // Every count on the map and in the reader covers the entries that phones and desktops
  // share, so a shared link reads the same numbers on both. A desktop draws its older extra
  // points too, but no count includes them (strings.instrument.scope).
  const counted = useMemo(() => windowData?.entries.slice(0,windowData.sharedEntryCount) ?? null, [windowData]);
  const [unlocated, countRange] = useMemo(() => {
    let count = 0;
    for (const entry of counted ?? []) {
      const areas = entry.data.areas;
      for (let i = 0; i < areas.kind.length; i++) if (areas.kind[i] === 0 && (language === null || areas.lang[i] === language)) count += areas.n[i] as number;
    }
    return [count, counted ? countCollectionRange(counted) : ""] as const;
  }, [counted, language]);
  const [runtime, setRuntime] = useState<ReturnType<typeof mountMap> | null>(null);
  useEffect(() => {
    runtime?.setEntries(coverage.mapData?.entries ?? noEntries, language);
  }, [runtime, coverage.mapData, language]);
  const topic = useTopic();
  const topicCap = settled ? createLensCap(settled.longitude, settled.latitude, settled.radiusKm / EARTH_RADIUS_KM) : null;
  const currentPage = !moving && !coverage.failed && topicPage?.topic === topic &&
    topicPage.language === language && topicPage.entries === windowData?.entries && topicCap &&
    topicPage.cap.chordSquared === topicCap.chordSquared && topicPage.cap.center.every((value, i) => value === topicCap.center[i])
    ? topicPage : null;
  const topicRows = topic ? currentPage?.rows ?? noEntries : null;
  // The same call as the reader's area rows, so the total equals the sum of their counts.
  const areaReports = useMemo(() => !windowData || topic ? null :
    areaGroups(windowData.entries, areaCodes, language, windowData.sharedEntryCount)
      .reduce((sum, group) => sum + group.count, 0), [windowData, areaCodes, language, topic]);
  useEffect(() => { runtime?.setTopicRows(topicRows); }, [runtime, topicRows]);
  useEffect(() => {
    if (!requestedStory || !runtime || webgl !== "ready" || !windowData) return;
    // History listeners can run in different React commits. Keep the request until the
    // point window belongs to the destination, even if the old window also contains that ID.
    const url = new URL(location.href);
    const target = readEdition(url), shown = windowData.selection ?? latestEdition;
    if (target.at !== shown.at || target.span !== shown.span ||
        frozenView(url) !== (coverage.shownNow?.frozen ?? null)) return;
    if (runtime.showStory(requestedStory.id, requestedStory.keepCamera)) clearStoryRequest();
  },[runtime,webgl,windowData,topicRows,requestedStory,clearStoryRequest,coverage.shownNow]);
  // The map keeps the callbacks it was made with, and these change with the view.
  const pressed = useRef({replayListed, stepToLight});
  useEffect(() => { pressed.current = {replayListed, stepToLight}; }, [replayListed, stepToLight]);
  const [explored, setExplored] = useState(false);
  const onExplore = useCallback(() => setExplored(true), []);
  const [preview, setPreview] = useState<{point:StoryPoint; pinned:boolean} | null>(null);
  const onPreview = useCallback((point: StoryPoint | null, pinned: boolean) => setPreview(point ? {point,pinned} : null), []);
  useEffect(() => { if (opening) runtime?.setOpening(opening.longitude, opening.latitude); }, [runtime,opening]);
  const viewport = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const rim = useRef<HTMLDivElement>(null);
  // A page loaded from the server ran the inline script already. After a navigation inside the
  // app (from the not-found page, say) it did not: run the same code now.
  useEffect(() => {
    const img = document.getElementById(FIRST_PAINT_IMG_ID);
    if (!img || img.getAttribute("src")) return;
    firstPaint(document, new Date().getTimezoneOffset(), GLOBE_BASE, pickGlobe, sharedCenter(new URLSearchParams(location.search).get("ll")));
    rememberPress(document);
  }, []);
  useEffect(() => {
    if (webgl !== "unavailable" && webgl !== "lost") return;
    const centre = shared ?? (opening ? [opening.longitude,opening.latitude] as [number,number] : null);
    firstPaint(document,new Date().getTimezoneOffset(),GLOBE_BASE,pickGlobe,centre);
  }, [webgl,shared,opening]);
  useEffect(() => {
    const container = webglContainer, visible = viewport.current, reticle = ring.current, glow = rim.current;
    if (!container || !visible || !reticle || !glow) return;
    let active = true;
    let dispose: (() => void) | undefined;
    async function start() {
      const svg = document.getElementById(FIRST_PAINT_IMG_ID) as HTMLImageElement;
      await svg.decode().catch(() => undefined);
      // Give the browser a paint opportunity before parsing the renderer.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (!active) return;
      if (!hasWebGL2(document)) { setWebGL("unavailable"); return; }
      const base = dataPlaneBase(new URL(location.href), SITE_HOSTS);
      if (!base) { setWebGL("lost"); return; }
      const { mountMap } = await import("./interactive-map");
      if (!active) return;
      // Start over the globe that is already on the page (first-paint.ts).
      const shared = sharedCenter(new URL(location.href).searchParams.get("ll"));
      const initial = pickGlobe(shared ? -4 * shared[0] : new Date().getTimezoneOffset());
      const runtime = mountMap({
        container: container as HTMLDivElement, placeholder: svg, viewport: visible as HTMLElement, ring: reticle as HTMLElement, rim: glow as HTMLElement,
        base, center: [initial.lon, GLOBE_LATITUDE], onCamera, onDestination, onMode: setMapMode,
        onAreas: setAreaCodes, onPlace: setPlace, onPick:setPickedStory, onUnloaded: story => pressed.current.replayListed(story), onLight: story => pressed.current.stepToLight(story), onPreview, onExplore, toggleTiming,
        onReady(ready) { if (active) setWebGL(ready ? "ready" : "lost"); },
      });
      attachMap(runtime);
      setRuntime(runtime);
      dispose = () => {
        attachMap(null);
        setRuntime(null);
        runtime.destroy();
      };
    }
    void start().catch(() => { if (active) setWebGL("lost"); });
    return () => { active = false; dispose?.(); };
  }, [webglContainer, setWebGL, onCamera, onDestination, setMapMode, setAreaCodes, setPlace, setPickedStory, onPreview, onExplore, toggleTiming, attachMap]);
  return (
    <div className={styles.stage} inert={reading} aria-hidden={reading || undefined}>
      {/* The inline script after this element sets src before React loads (first-paint.ts). */}
      <img
        id={FIRST_PAINT_IMG_ID}
        className={styles.svg}
        alt={strings.globe.alt}
        fetchPriority="high"
        // Element Timing: when the SVG globe painted (plan §11, "SVG paints in < 1 s").
        elementtiming="first-paint-globe"
        suppressHydrationWarning
      />
      {/* Behind the map, so that names at the edge keep their own colour. */}
      <div className={styles.glow} aria-hidden="true"><div ref={rim} className={styles.rim} hidden /></div>
      <div ref={setWebglContainer} className={styles.webgl}
        aria-hidden={webgl !== "ready"} inert={webgl !== "ready"} />
      <div ref={viewport} className={styles.viewport} data-camera={moving || flying ? "moving" : "still"}
        data-ground={camera && camera.radiusKm < CLOSE_KM ? "close" : undefined}>
        <div className={styles.top}>
          {webgl === "ready" && arrived && camera && counted && <Instrument ref={instrument} entries={counted}
            camera={camera} language={language} topic={topic} within={strings.instrument.within.replace("{radius}", readableKm(camera.radiusKm))}
            matches={topic ? currentPage?.rows ?? null : null} timing={timing} onToggleTiming={toggleTiming} compact={!!preview} />}
          {webgl === "ready" && mapMode === "own-only" &&
            <p className={`${styles.notice} ${styles.lowDetailNotice}`}>{strings.globe.coarse}</p>}
        </div>
        <div ref={ring} data-lens-ring className={styles.ring} aria-hidden="true" />
        {/* Along the lower edge: what the map is, what to do with it, and how close it is. */}
        <div className={styles.foot}>
          <AboutMap zoom={camera?.zoom} touched={explored} topicNote={topic ? readerStrings.topicDots : null}
            position={camera && {centre: formatCoordinates(camera.latitude, camera.longitude), radius: strings.instrument.within.replace("{radius}", readableKm(camera.radiusKm))}}
            unlocated={windowData ? unlocated : null} wider={moving || flying ? null : areaReports} range={countRange}
            older={!!windowData && windowData.entries.length > (counted?.length ?? 0)}
            timing={timing === true} onToggleTiming={toggleTiming} />
          {webgl === "ready" && !shared && !explored && !preview && <p className={styles.hint}>{strings.globe.explore}</p>}
          {webgl === "ready" && camera && <div className={styles.zoom} role="group" aria-label={strings.globe.zoom}>
            <button type="button" aria-label={strings.globe.zoomIn} title={strings.globe.zoomIn} disabled={camera.radiusKm <= 1.02}
              onClick={() => runtime?.zoomBy(0.75)}>+</button>
            <button type="button" aria-label={strings.globe.zoomOut} title={strings.globe.zoomOut} disabled={camera.radiusKm >= 2999}
              onClick={() => runtime?.zoomBy(-0.75)}>−</button>
          </div>}
        </div>
        {webgl === "ready" && preview && windowData && <Suspense fallback={null}>
          <MapStory key={windowData.base + preview.point.entry.ref.key + "/" + preview.point.row} base={windowData.base} {...preview}
            focusClose={newspaperPinOpen || (pinFromList && "lost")} lowDetail={mapMode === "own-only"}
            close={() => runtime?.dismiss(!returnToNewspaper())} />
        </Suspense>}
        {webgl === "lost" && <p role="status" className={styles.notice}>{strings.globe.mapFailed}</p>}
      </div>
    </div>
  );
}
