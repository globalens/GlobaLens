"use client";

// Everything about the map that a reader wants once: what the lights mean, what the numbers count,
// where the ring is and who made the data. One button opens it. The credit stands beside the button
// when the map appears, and folds into it (osmfoundation.org/wiki/Licence/Attribution_Guidelines).
import { strings } from "@globalens/ui";
import { useEffect, useState } from "react";

import { Attribution } from "../shell/attribution";
import { PageLinks } from "../shell/pages";
import styles from "./about-map.module.css";
import { useGlobeStage } from "./provider";

const copy = strings.about;
const PANEL = "about-map";
/** The guideline asks for five seconds. */
const CREDIT_MS = 7000;
const fill = (text: string, name: string, value: string) => text.replace(`{${name}}`, value);

export function AboutMap({ zoom, position, touched, topicNote, unlocated, wider, range, older, timing, onToggleTiming }: {
  zoom: number | undefined;
  position: { centre: string; radius: string } | null;
  /** The visitor has moved the map, so the credit may fold. */
  touched: boolean;
  /** With a topic chosen the dots mean something else. */
  topicNote: string | null;
  unlocated: number | null;
  wider: number | null;
  range: string;
  /** This screen draws lights from before the counted time. */
  older: boolean;
  timing: boolean;
  onToggleTiming(): void;
}) {
  const { webgl, mapMode, coverage } = useGlobeStage();
  const live = webgl === "ready";
  // Closer views draw another map, whose makers are named in their turn.
  const detail = live && (mapMode === "openfreemap-only" || (mapMode === "full" && (zoom ?? 0) >= 7));
  const [shown, setShown] = useState<{ detail: boolean } | null>(null);
  useEffect(() => {
    if (!live) return;
    setShown({ detail });
    const timer = window.setTimeout(() => setShown(null), CREDIT_MS);
    return () => window.clearTimeout(timer);
  }, [live, detail]);
  // Not at the day's read limit: the credits under the list are gone then, and this is the one left on screen.
  const folded = live && !coverage.atLimit && (!shown || (touched && !shown.detail));
  return <div className={styles.about}>
    <button type="button" className={styles.open} popoverTarget={PANEL} aria-haspopup="dialog" aria-label={copy.title} title={copy.title}>
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M10 8.7v5.6M10 5.3v.6" /></svg>
    </button>
    <p className={styles.credit} data-folded={folded || undefined} data-detail={detail || undefined}>
      {detail && <><a href="https://openmaptiles.org/">{strings.attribution.openMapTiles}</a>{" "}</>}
      <span className={styles.line}>
        {live && <><a href="https://www.openstreetmap.org/copyright">{strings.attribution.osmShort}</a>{" · "}</>}
        <a href="https://www.gdeltproject.org/" title={strings.attribution.gdeltTitle}>{strings.attribution.gdelt}</a>
      </span>
    </p>
    <section id={PANEL} popover="auto" role="dialog" aria-labelledby="about-map-title" className={styles.panel}>
      <div className={styles.head}>
        <h2 id="about-map-title">{copy.title}</h2>
        <button type="button" popoverTarget={PANEL} popoverTargetAction="hide" aria-label={copy.close}>×</button>
      </div>
      {live && <>
        <h3>{copy.seeing}</h3>
        {topicNote ? <p className={styles.sign}><i className={styles.disc} aria-hidden="true" />{topicNote}</p> : <>
          <p className={styles.sign}><span className={styles.lights} aria-hidden="true"><i /><i /><i /></span>{copy.light}</p>
          <p className={styles.sign}><i className={styles.wash} aria-hidden="true" />{copy.area}</p>
        </>}
        <h3>{copy.counting}</h3>
        <p>{copy.counted}</p>
        {(!!wider || !!unlocated) && <p>{!!wider && fill(copy.wider, "count", wider.toLocaleString("en-US"))} {!!unlocated && fill(copy.unlocated, "count", unlocated.toLocaleString("en-US"))}</p>}
        {range && <p>{fill(copy.collected, "range", range)} {older && copy.older}</p>}
      </>}
      {live && position && <>
        <h3>{copy.where}</h3>
        <p className={styles.position}><span aria-label={strings.globe.center}>{position.centre}</span>, {position.radius}</p>
      </>}
      <h3>{copy.credits}</h3>
      <Attribution zoom={zoom} label={copy.credits} className={styles.credits} />
      <h3>{copy.more}</h3>
      <PageLinks label={copy.more} className={styles.pages} />
      {live && <button type="button" className={styles.timing} title={strings.instrument.timingKeys} aria-keyshortcuts={strings.instrument.timingKeys} aria-pressed={timing} onClick={onToggleTiming}>{strings.instrument.toggleTiming}</button>}
    </section>
  </div>;
}
