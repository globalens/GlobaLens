"use client";

// The chrome around the persistent globe: the top bar, the "News from this area" panel (a drawer with
// three detents on a phone, frame 3), its plain states, and the credits.
import { Panel, strings } from "@globalens/ui";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";

import { createLensCap } from "@globalens/lens/cap";
import { type CoverageEntry, vectorsFor } from "../globe/coverage";
import { fromWater, viewName, type ViewName } from "../globe/geographic-name";
import { headingName } from "../globe/picked-place";
import { EARTH_RADIUS_KM, MAX_APERTURE_KM, readableKm } from "../globe/geometry";
import type { LensResultsProps } from "../lens/results";
const Headlines = lazy(() => import("../lens/results").then(({ LensResults }) => ({
  default: ({view}: {view: LensResultsProps<CoverageEntry> | null}) => view && <LensResults {...view} />,
})));
import { useGlobeStage, type Detent } from "../globe/provider";
import { SAVED_DAY } from "../data/hosts";
import { openLatest, openSavedDay } from "../reader/latest";
import { Attribution } from "./attribution";
import { PageLinks } from "./pages";
import paper from "./paper.module.css";
import { LOADING_QUIET_MS, panelBlocks } from "./state";
import { CoverageWarning, StateBlocks } from "./states";
import styles from "./shell.module.css";
import { isFeedWarning, LanguageControls, TopBar } from "./top-bar";

/** How often the states are looked at again (stale after 45 minutes). */
const TICK_MS = 30_000;
const NEXT_DETENT: Record<Detent, Detent> = { peek: "half", half: "full", full: "peek" };
const wideQuery = "(min-width: 768px)";
const isWide = () => window.matchMedia(wideQuery).matches;
function subscribeWide(notify: () => void) {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

function useClock(data: { phase: string }): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const interval = window.setInterval(tick, TICK_MS);
    // While loading, look again once the quiet second is over: the skeleton shows after it.
    const quiet = data.phase === "loading" ? window.setTimeout(tick, LOADING_QUIET_MS) : undefined;
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(quiet);
    };
  }, [data.phase]);
  return now;
}

export function Shell({ children, tools }: { children?: ReactNode; tools?: ReactNode }) {
  const { webgl, detent, reading, setDetent, feed, coverage, view, settled, moving, areaCodes, place, picked, naming, language, shared, sharedRadiusKm, peeking, navigationRevision } = useGlobeStage();
  const drawerHandle = useRef<HTMLButtonElement>(null);
  const gripStart = useRef<{x:number; y:number} | null>(null);
  const wasSwipe = useRef(false);
  const topBarRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  // Browser text scaling can grow the two clocks and the place name independently.
  useLayoutEffect(() => {
    const bar = topBarRef.current, panel = panelRef.current, app = bar?.parentElement;
    if (!app || !bar || !panel) return;
    const heading = panel.querySelector(":scope > header");
    const measure = () => {
      app.style.setProperty("--gl-inset-top", bar.offsetHeight + "px");
      // Keep the pinned controls on roomy screens. If they'd occupy most of the reader,
      // scroll the entire drawer as one document.
      panel.toggleAttribute("data-scroll-reader", !!(reading && heading &&
        heading.getBoundingClientRect().height > panel.clientHeight / 2));
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [bar, panel, heading]) if (element) observer.observe(element);
    const revealFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!panel.hasAttribute("data-scroll-reader") || !(target instanceof HTMLElement) ||
          !target.matches(":focus-visible")) return;
      const bounds = target.getBoundingClientRect();
      const top = panel.getBoundingClientRect().top + panel.clientTop;
      const bottom = top + panel.clientHeight;
      // Native keyboard focus may stop after revealing only a sliver of a link.
      // Leave oversized targets to the browser and keep the focus outline inside this drawer.
      if (bounds.height > panel.clientHeight) return;
      const outline = Math.min(4, (panel.clientHeight - bounds.height) / 2);
      if (bounds.top < top + outline)
        panel.scrollBy({top: bounds.top - top - outline, behavior: "instant"});
      else if (bounds.bottom > bottom - outline)
        panel.scrollBy({top: bounds.bottom - bottom + outline, behavior: "instant"});
    };
    panel.addEventListener("focusin", revealFocus);
    return () => {
      panel.removeEventListener("focusin", revealFocus);
      observer.disconnect();
      app.style.removeProperty("--gl-inset-top");
      panel.removeAttribute("data-scroll-reader");
      panel.scrollTop = 0;
    };
  }, [reading]);
  // A drag on the grip belongs to the drawer. Unless the page says so, Chrome follows it with a fling,
  // which `touch-action: none` hides but does not stop, and the next tap only ends that fling.
  // React listens passively, so this one listener is added by hand.
  useEffect(() => {
    const grip = drawerHandle.current;
    const claim = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    grip?.addEventListener("touchmove", claim, {passive:false});
    return () => grip?.removeEventListener("touchmove", claim);
  }, []);
  const { data, retry } = feed;
  const staticLens = webgl === "unavailable" || (webgl === "lost" && !settled);
  const staticRadiusKm = sharedRadiusKm ?? MAX_APERTURE_KM;
  const latitude = shared?.[1] ?? view.lat, longitude = shared?.[0] ?? view.lon;
  const mapPlace = !staticLens && settled ? place : null;
  const nameLon = staticLens ? longitude : settled?.longitude;
  const nameLat = staticLens ? latitude : settled?.latitude;
  const reachKm = staticLens ? staticRadiusKm : settled?.radiusKm ?? (picked ? sharedRadiusKm ?? undefined : undefined);
  const [fallbackPlace, setFallbackPlace] = useState<ViewName & {latitude:number; longitude:number} | null>(null);
  useEffect(() => {
    if (mapPlace || nameLon === undefined || nameLat === undefined || reachKm === undefined) return;
    let active = true;
    void viewName(nameLon, nameLat, reachKm).then(name => {
      if (active) setFallbackPlace({...name, latitude:nameLat, longitude:nameLon});
    }).catch(() => { /* A missing application chunk leaves the worldwide heading. */ });
    return () => { active = false; };
  }, [mapPlace, nameLon, nameLat, reachKm]);
  // After a zoom the last name stays until the next one is known, unless its place is no longer in the ring.
  const fallback = !naming && !mapPlace && fallbackPlace && fallbackPlace.latitude === nameLat && fallbackPlace.longitude === nameLon &&
    reachKm !== undefined && fallbackPlace.km <= reachKm ? fallbackPlace : null;
  const placeName = (picked && headingName(picked.name)) || (naming ? null : mapPlace) || (fallback && headingName(fallback.name));
  const projectedCap = useMemo(() => {
    if (staticLens) return createLensCap(longitude, latitude, staticRadiusKm / EARTH_RADIUS_KM);
    // A settled ring already has projected coordinates and radius while its tiles load.
    return settled ? createLensCap(settled.longitude, settled.latitude, settled.radiusKm / EARTH_RADIUS_KM) : null;
  }, [staticLens, settled, latitude, longitude, staticRadiusKm]);
  // Depend on the exact values consumed by Lens membership, not sub-float32 camera noise.
  const [capX, capY, capZ] = projectedCap?.center ?? [];
  const chordSquared = projectedCap?.chordSquared;
  const cap = useMemo(() => capX === undefined || capY === undefined || capZ === undefined || chordSquared === undefined
    ? null : {center:[capX, capY, capZ] as const, chordSquared}, [capX, capY, capZ, chordSquared]);
  const windowData = coverage.windowData;
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false);
  const earlyHeadlines = wide && data.phase === "ready";
  const headlineView = windowData && cap ? {
    base: windowData.base, entries: windowData.entries, sharedEntryCount: windowData.sharedEntryCount,
    onCopiesOpen: () => {
      if (detent === "peek" && window.matchMedia("(max-width: 767px)").matches) setDetent("half");
    },
    cap, language, vectorsFor, moving: webgl === "ready" && moving, limited: windowData.limited,
    areaCodes: webgl === "ready" ? areaCodes : [],
  } : null;
  const now = useClock(data);
  const pointer = data.phase === "ready" ? data.now : data.phase === "failed" ? data.lastGood : null;
  const displayed = coverage.shownNow ?? pointer;
  const cached = !!displayed && (data.phase === "failed" || displayed.seq !== pointer?.seq);
  // A link's index can outlive the headlines it points to. Without them there is nothing to show. A preview
  // that is out of reads for the day has not lost them, and its own notice below says when they are back.
  const emptied = data.phase === "ready" && !!data.now.frozen && coverage.failed && !coverage.atLimit && !windowData;
  // On a saved day such a link opens the same view in the day that is here, and one sentence says so.
  const lost = SAVED_DAY !== null && (data.phase === "failed" ? data.saved === "gone" : emptied && coverage.gone);
  const [moved, setMoved] = useState<number | null>(null);
  useEffect(() => {
    if (!lost || SAVED_DAY === null) return;
    openSavedDay(SAVED_DAY);
    setMoved(navigationRevision + 1);
  }, [lost]);
  const blocks = lost ? [] : panelBlocks({
    data: emptied ? { phase: "failed", lastGood: null, saved: coverage.gone ? "gone" : "unreachable" } : data,
    nowMs: now,
    webgl: webgl === "unavailable" ? "unavailable" : webgl === "pending" ? "unknown" : "available",
    savedDay: SAVED_DAY !== null,
  });

  // Keep the first original in view when the phone drawer is peeking.
  // The visible warning and its details share the existing data-clock disclosure.
  const populatedPeek = peeking && !!windowData?.entries.length;
  const archived = !!displayed && now - displayed.writtenAt > 86_400_000;
  const clockBlocks = blocks.filter(block => (populatedPeek && block.kind === "saved") ||
    ((populatedPeek || archived) && (block.kind === "stale" || block.kind === "paused" || block.kind === "failed")))
    .filter(isFeedWarning);
  function seeLatest() {
    openLatest(detent);
    // The control that was pressed goes away with the saved view.
    document.getElementById("data-clock-summary")?.focus({preventScroll: true});
  }
  const panelStatus = blocks.filter(block => !clockBlocks.some(warning => warning === block));
  const drawerAction = detent === "full" ? strings.panel.moreMap : strings.panel.moreNews;
  // The city large, its country beside or below it. The heading still reads as one name.
  const [town = "", ...country] = placeName?.split(", ") ?? [];
  const water = picked ? null : fromWater(placeName);
  // "120 km north of Nuuk" is a point, and nothing lies within some distance of an ocean.
  const reach = !placeName || reachKm === undefined ? "\u00a0" : !picked && fallback?.point ? strings.panel.reachPoint.replace("{radius}", readableKm(reachKm))
    : water ? (water.article ? strings.panel.fromThe : strings.panel.from) : picked?.region ? strings.panel.around : strings.panel.reach.replace("{radius}", readableKm(reachKm));

  return (
    <>
      <TopBar ref={topBarRef} savedDay={SAVED_DAY} doc={displayed} nowMs={now} cached={cached} warnings={clockBlocks} retry={retry} onLatest={seeLatest} coverageFailed={populatedPeek && coverage.failed} retryCoverage={coverage.retry}>
        {tools}
      </TopBar>
      <Panel
        ref={panelRef}
        id="reader-headlines"
        label={strings.panel.label}
        className={`${paper.paper} ${styles.panel}`}
        header={
          <>
            <div className={styles.panelHeading}>
              <button
                type="button"
                className={styles.grab}
                ref={drawerHandle}
                aria-expanded={detent !== "peek"}
                aria-label={drawerAction}
                onPointerDown={event => {
                  if (!event.isPrimary || event.button !== 0) return;
                  wasSwipe.current = false;
                  gripStart.current = {x:event.clientX, y:event.clientY};
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerCancel={() => {gripStart.current = null;}}
                onPointerUp={event => {
                  const start = gripStart.current;
                  if (!event.isPrimary || !start) return;
                  gripStart.current = null;
                  const dy = event.clientY - start.y, dx = event.clientX - start.x;
                  wasSwipe.current = Math.max(Math.abs(dx), Math.abs(dy)) >= 24;
                  if (wasSwipe.current && Math.abs(dy) > Math.abs(dx)) {
                    setDetent(dy < 0 ? (detent === "peek" ? "half" : "full") : (detent === "full" ? "half" : "peek"));
                  }
                }}
                onClick={event => {
                  if (!event.detail || !wasSwipe.current) setDetent(NEXT_DETENT[detent]);
                }}
              >
                <span className={styles.grabBar} aria-hidden="true" />
                <span className={styles.detentAction} aria-hidden="true">
                  {drawerAction} {detent === "full" ? "↓" : "↑"}
                </span>
              </button>
              {detent === "half" && <button type="button" className={styles.backToMap}
                onClick={() => {setDetent("peek"); drawerHandle.current?.focus();}}>{strings.panel.moreMap} <span aria-hidden="true">↓</span></button>}
              {/* One phrase in two sizes: "News within 100 km of" and then the place. */}
              <p className={styles.reach}>
                {reach}
              </p>
              <h2 className={styles.place} aria-label={placeName ?? undefined} style={placeName ? {"--letters": town.length} as CSSProperties : undefined}>
                {placeName ? <bdi lang="en" dir="ltr"><span className={styles.town}>{town}{country.length > 0 && <span className={styles.comma}>,</span>}</span>{country.length > 0 && <span className={styles.country}> {country.join(", ")}</span>}</bdi> : strings.panel.local}
              </h2>
            </div>
            <LanguageControls />
          </>
        }
      >
        <StateBlocks blocks={panelStatus} onRetry={emptied ? coverage.retry : retry} onLatest={SAVED_DAY === null ? seeLatest : undefined} />
        {moved === navigationRevision && <p className={styles.state} role="status">{strings.states.savedMoved}</p>}
        {shared && staticLens &&
          <p className={styles.state}>{strings.globe.staticLens.replace("{radius}", readableKm(staticRadiusKm))}</p>}
        {!populatedPeek && coverage.failed && !emptied && <CoverageWarning cached={!!windowData} atLimit={coverage.atLimit} onRetry={coverage.retry} />}
        {data.phase === "ready" && !windowData && !coverage.failed && <p className={styles.state} role="status">{strings.globe.coverageLoading}</p>}
        {windowData && !windowData.entries.length && !cap &&
          <p className={styles.state} role="status">{windowData.limited ? strings.headlines.limitedEmpty : strings.headlines.empty}</p>}
        {/* On desktop, initialize the reader while the point window is arriving. */}
        {(earlyHeadlines || headlineView) && <div className={moving ? styles.frozen : undefined} hidden={!headlineView}>
          <Suspense fallback={null}><Headlines view={headlineView} /></Suspense>
        </div>}
        {children}
        {windowData && <div className={styles.end}><PageLinks label={strings.about.pages} /><Attribution /></div>}
      </Panel>
    </>
  );
}
