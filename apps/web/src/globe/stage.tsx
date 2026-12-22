"use client";

// The globe: the SVG first paint and, from task 13, the WebGL canvas above it.
import { readerStrings, strings } from "@globalens/ui";
import { createLensCap } from "@globalens/lens/cap";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dataPlaneBase } from "../data/base";
import { SITE_HOSTS } from "../data/hosts";
import { Attribution } from "../shell/attribution";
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

export function GlobeStage() {
  const { topicPage, areaCodes, moving, flying, setFlying, settled, shared, reading, setWebglContainer, webglContainer, setWebGL, webgl, onCamera: publishCamera, setMapMode, mapMode, coverage, setAreaCodes, setPlace, language, opening, attachMap, setPickedStory, requestedStory, clearStoryRequest, newspaperPinOpen, returnToNewspaper } = useGlobeStage();
  // Only the map HUD and its credits need the camera during a drag. The Lens consumes
  // movement transitions and settled views, so its rows stay in place throughout the turn.
  const instrument = useRef<InstrumentHandle>(null);
  // null until the visitor first opens the panel, so nothing is announced on landing.
  const [timing, setTiming] = useState<boolean | null>(null);
  const toggleTiming = useCallback(() => setTiming(open => !open), []);
  const [camera, setCamera] = useState<CameraSample | null>(null);
  // On the way to a chosen place the newspaper already shows it, while the readout follows the ring.
  const onCamera = useCallback((next: CameraSample, phase: CameraPhase) => {
    instrument.current?.sample(next);
    setCamera(next);
    setFlying(phase === "flying");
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
  const [explored, setExplored] = useState(false);
  const onExplore = useCallback(() => setExplored(true), []);
  const [preview, setPreview] = useState<{point:StoryPoint; pinned:boolean} | null>(null);
  const onPreview = useCallback((point: StoryPoint | null, pinned: boolean) => setPreview(point ? {point,pinned} : null), []);
  useEffect(() => { if (opening) runtime?.setOpening(opening.longitude, opening.latitude); }, [runtime,opening]);
  const viewport = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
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
    const container = webglContainer, visible = viewport.current, reticle = ring.current;
    if (!container || !visible || !reticle) return;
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
        container: container as HTMLDivElement, placeholder: svg, viewport: visible as HTMLElement, ring: reticle as HTMLElement,
        base, center: [initial.lon, GLOBE_LATITUDE], onCamera, onDestination, onMode: setMapMode,
        onAreas: setAreaCodes, onPlace: setPlace, onPick:setPickedStory, onPreview, onExplore, toggleTiming,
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
      <div ref={setWebglContainer} className={styles.webgl}
        aria-hidden={webgl !== "ready"} inert={webgl !== "ready"} />
      <div ref={viewport} className={styles.viewport} data-camera={moving || flying ? "moving" : "still"}>
        {/* The readout, the low-detail notice and the opening hint share the top edge without overlapping. */}
        <div className={styles.corner}>
          {webgl === "ready" && camera && counted && <Instrument ref={instrument} entries={counted}
            camera={camera} language={language} stories={currentPage?.stories ?? null} topic={topic}
            matches={topic ? currentPage?.rows ?? null : null} timing={timing} onToggleTiming={toggleTiming}
            areaReports={moving || flying ? null : areaReports} compact={!!preview} />}
          {webgl === "ready" && mapMode === "own-only" &&
            <p className={`${styles.notice} ${styles.lowDetailNotice}`}>{strings.globe.coarse}</p>}
          {webgl === "ready" && !explored && !preview && <p className={styles.hint}>{strings.globe.explore}</p>}
        </div>
        <div ref={ring} data-lens-ring className={styles.ring} aria-hidden="true" />
        {webgl === "ready" && camera && <div className={styles.hud}>
          <span aria-label={strings.globe.radius}>{`≈ ${readableKm(camera.radiusKm)} km`}</span>
          <small>{strings.globe.auto}</small>
        </div>}
        {webgl === "ready" && camera && <div className={styles.zoom} role="group" aria-label={strings.globe.zoom}>
          <button type="button" aria-label={strings.globe.zoomIn} title={strings.globe.zoomIn} disabled={camera.radiusKm <= 1.02}
            onClick={() => runtime?.zoomBy(0.75)}>+</button>
          <button type="button" aria-label={strings.globe.zoomOut} title={strings.globe.zoomOut} disabled={camera.radiusKm >= 2999}
            onClick={() => runtime?.zoomBy(-0.75)}>−</button>
        </div>}
        <div className={styles.mapControls}>
          {webgl === "ready" && camera && <div className={styles.coords} aria-label={strings.globe.center}>
            {formatCoordinates(camera.latitude, camera.longitude)}
          </div>}
          <details className={styles.legend} hidden={webgl !== "ready"}>
            <summary>{strings.globe.key}</summary>
            {windowData && <p>{strings.instrument.scope}</p>}
            {windowData && <button type="button" aria-pressed={timing === true} onClick={toggleTiming}>
              {strings.instrument.toggleTiming}</button>}
            {topic ? <p><i className={styles.disc} aria-hidden="true" />{readerStrings.topicDots}</p> : <>
            <p><span className={styles.lights} aria-hidden="true"><i /><i /><i /></span>{strings.globe.city}</p>
            <p><i className={styles.wash} aria-hidden="true" />{strings.globe.area}</p>
            <p><i className={styles.noPoint} aria-hidden="true" />{strings.globe.unlocated}
              {windowData && <b>{unlocated.toLocaleString("en-US")}</b>}</p>
              {countRange && <p>{strings.countScope} · {countRange}</p>}</>}
          </details>
          {!reading && <Attribution zoom={camera?.zoom} />}
        </div>
        {webgl === "ready" && preview && windowData && <Suspense fallback={null}>
          <MapStory key={windowData.base + preview.point.entry.ref.key + "/" + preview.point.row} base={windowData.base} {...preview}
            focusClose={newspaperPinOpen} lowDetail={mapMode === "own-only"}
            close={() => runtime?.dismiss(!returnToNewspaper())} />
        </Suspense>}
        {webgl === "lost" && <p role="status" className={styles.notice}>{strings.globe.mapFailed}</p>}
      </div>
    </div>
  );
}
