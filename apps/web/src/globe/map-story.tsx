"use client";

import { EnglishLine, headlineLanguage, directionOf, langByIndex, publisherUrl, strings } from "@globalens/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { dayFetch, DayLimit } from "../data/day-limit";
import { TitleCache } from "../lens/title-cache";
import type { CityTitle } from "@globalens/lens/title-table";
import { pointTitleQuery } from "./point-title";
import { lightPlace, type Light } from "./story-point";
import { readableKm } from "./geometry";
import { NEAR_KM, nearestCity } from "./places";
import styles from "./stage.module.css";

let lastCache: TitleCache | null = null;

/** A report whose title only names a page has no headline to show, but its article can be opened. */
export function NoHeadline({report, pinned}: {report:CityTitle | null; pinned:boolean}) {
  const url = publisherUrl(report?.url);
  const outlet = report?.outlet.trim() || url?.hostname;
  return <>
    <p>{strings.globe.noHeadline}</p>
    {outlet && (url && pinned ? <a href={url.href} target="_blank" rel="noopener noreferrer"><bdi>{outlet}</bdi></a> : <bdi>{outlet}</bdi>)}
  </>;
}

export function MapStory({base, point, pinned, focusClose, lowDetail, close}: {
  base:string; point:Light; pinned:boolean; /** "lost" takes the keyboard only from a button that went away. */
  focusClose:boolean | "lost"; lowDetail:boolean; close:()=>void;
}) {
  // A listed headline has its words already. The others are read.
  const known = "place" in point ? point : null;
  const [row, setRow] = useState<CityTitle | null>(known);
  const [leftOut, setLeftOut] = useState<CityTitle | null>(null);
  const [status, setStatus] = useState<"loading" | "more" | "missing" | "error" | "limit" | "ready">(known ? "ready" : "loading");
  const [entry, pointRow] = "place" in point ? [null, 0] : [point.entry, point.row];
  const place = useMemo(() => {
    if (!pinned) return null;
    const {longitude, latitude} = lightPlace(point);
    const city = nearestCity(longitude, latitude);
    return (city.km <= NEAR_KM ? strings.globe.nearPlace : strings.globe.farPlace.replace("{distance}", readableKm(city.km))).replace("{place}", city.name);
  }, [point, pinned]);
  const advance = useRef<(() => void) | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const cue = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState<"fits" | "more" | "end">("fits");
  useEffect(() => {
    const area = body.current;
    const details = content.current;
    const footer = cue.current;
    if (!pinned || !area || !details || !footer) return;
    const update = () => {
      // Measure against the available space before the cue occupies a row.
      const reserved = getComputedStyle(footer).position === "absolute" ? 0 : footer.offsetHeight;
      const overflows = getComputedStyle(area).overflowY === "auto"
        && area.scrollHeight > area.clientHeight + reserved + 1;
      setScroll(!overflows ? "fits" : area.scrollTop < area.scrollHeight - area.clientHeight - 1 ? "more" : "end");
    };
    const observer = new ResizeObserver(update);
    observer.observe(area);
    observer.observe(details);
    area.addEventListener("scroll", update, {passive:true});
    update();
    return () => {
      observer.disconnect();
      area.removeEventListener("scroll", update);
    };
  }, [pinned]);
  useEffect(() => {
    if (focusClose === true || (focusClose && document.activeElement === document.body)) closeButton.current?.focus({preventScroll:true});
  }, [focusClose]);
  useEffect(() => {
    if (!entry) return;
    const request = new AbortController();
    if (lastCache?.base !== base) lastCache = new TitleCache(base);
    const query = pointTitleQuery(base, {entry,row:pointRow}, lastCache, dayFetch);
    let reading = false;
    advance.current = () => {
      if (reading || request.signal.aborted) return;
      reading = true;
      setStatus("loading");
      query.next(request.signal).then(page => {
        if (request.signal.aborted) return;
        const match = page.rows[0] ?? null;
        setRow(match);
        setLeftOut(query.leftOut);
        setStatus(match ? "ready" : page.more ? "more" : "missing");
      }).catch(error => { if (!request.signal.aborted) setStatus(error instanceof DayLimit ? "limit" : "error"); })
        .finally(() => { reading = false; });
    };
    advance.current();
    return () => { request.abort(); advance.current = null; };
  }, [base, entry, pointRow]);
  const lang = row ? headlineLanguage(row.title, langByIndex(row.lang)?.tag ?? "und") : "und";
  const dir = directionOf(lang);
  const title = dir === "auto" || lang.startsWith("und-") ? <bdi>{row?.title}</bdi> : row?.title;
  const link = publisherUrl(row?.url)?.href;
  return <aside className={styles.story} aria-label={strings.globe.mapHeadline} data-pinned={pinned}
    onKeyDown={pinned ? event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    } : undefined}>
    <div className={styles.storyLabel}>{place ? <bdi>{place}</bdi> : <span>{strings.globe.mapHeadline}</span>}
      {pinned && <button ref={closeButton} type="button" aria-label={strings.globe.closeHeadline} onClick={close}>×</button>}
    </div>
    <div ref={body} className={styles.storyBody} tabIndex={scroll !== "fits" ? 0 : undefined}>
      <div ref={content} className={styles.storyContent}>
      {row ? <>
      {link && pinned ? <a href={link} target="_blank" rel="noopener noreferrer" lang={lang} dir={dir}>{title}</a>
        : <p lang={lang} dir={dir}>{title}</p>}
      <EnglishLine title={row.title} lang={lang} gloss={row.gloss} quiet={!pinned} />
      {row.outlet && <bdi>{row.outlet}</bdi>}
    </> : status === "more" || status === "error" ? <>
      <p>{status === "error" ? strings.headlines.failed : strings.globe.longHeadline}</p>
      {pinned && <button type="button" onClick={() => advance.current?.()}>{status === "error" ? strings.states.retry : strings.globe.loadHeadline}</button>}
    </> : status === "missing" ? <NoHeadline report={leftOut} pinned={pinned} /> : <p>{status === "limit" ? strings.globe.dayLimit : strings.headlines.loading}</p>}
      {(pinned || row) && <small className={styles.tagExplanation}>{pinned ? strings.globe.pinnedTagExplanation : strings.globe.tagExplanation}</small>}
      {pinned && lowDetail && <small className={styles.storyNotice}>{strings.globe.coarse}</small>}
      </div>
    </div>
    {pinned && <div ref={cue} className={styles.storyCue} data-scroll={scroll} aria-hidden="true">
      {strings.globe.storyScrollCue} ↓
    </div>}
  </aside>;
}
