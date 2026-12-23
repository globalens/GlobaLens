import { readerStrings, Badge, dataAgeLabel, formatMoment, formatUtc, interpolate, LANGS, strings } from "@globalens/ui";
import Link from "next/link";
import { type ReactNode, type Ref, useEffect, useRef } from "react";

import {collectionRange} from "../reader/edition";
import {pageZone, pageZoneName} from "../data/zone";
import {lastDataTime, type NowDoc} from "../data/now";
import { useGlobeStage } from "../globe/provider";
import { languageIndex, SHORTCUT_TAGS } from "../globe/view-state";
import { globeClocks } from "./clocks";
import type { PanelBlock } from "./state";
import { CoverageWarning, StateBlocks } from "./states";
import paper from "./paper.module.css";
import styles from "./shell.module.css";

const options = SHORTCUT_TAGS.map(tag => ({ tag, index: languageIndex(tag) as number }));

export function LanguageControls() {
  const {language, selectLanguage} = useGlobeStage();
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
          !(event.target instanceof Element) ||
          event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])") ||
          !/^[0-9]$/.test(event.key)) return;
      event.preventDefault();
      selectLanguage(options[Number(event.key) - 1]?.index ?? null);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selectLanguage]);
  const copy = strings.controls;
  return (
    <label className={styles.languages}>
      <span className="visually-hidden">{copy.languages}</span>
      <select value={language === null ? "" : LANGS[language]?.tag ?? ""} onChange={event => selectLanguage(languageIndex(event.currentTarget.value))}>
        <option value="">{copy.allLanguages}</option>
        {LANGS.map(lang => <option key={lang.tag} value={lang.tag} lang={lang.tag} dir={lang.dir}>{lang.endonym}</option>)}
      </select>
    </label>
  );
}

/** "2026-11-10" as the badge and as a sentence write it. It is a day in UTC, and the copy says so. */
function utcDay(day: string) {
  const at = Date.parse(day + "T00:00:00Z");
  const format = (month: "short" | "long") =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month, year: "numeric", timeZone: "UTC" }).format(at);
  return {short: format("short") + " UTC", long: format("long")};
}

type FeedWarning = Extract<PanelBlock, {kind: "stale" | "paused" | "failed" | "saved"}>;
export const isFeedWarning = (block: PanelBlock): block is FeedWarning =>
  block.kind === "stale" || block.kind === "paused" || block.kind === "failed" || block.kind === "saved";

export function TopBar({ref, savedDay, doc, nowMs, cached, children, warnings, retry, onLatest, coverageFailed, retryCoverage}: {
  ref?: Ref<HTMLElement>; savedDay: string | null; doc: NowDoc | null; nowMs: number; cached: boolean; children?: ReactNode;
  warnings: FeedWarning[]; retry: () => void; onLatest: () => void; coverageFailed: boolean; retryCoverage: () => void;
}) {
  const { language, coverage, goHome } = useGlobeStage();
  const replay = coverage.selection.at !== null || coverage.selection.span !== 24;
  const summary = useRef<HTMLElement>(null);
  function retryFromClock(action: () => void) {
    // A successful update removes its Retry button. Keep focus on the native disclosure.
    summary.current?.focus({preventScroll: true});
    action();
  }
  const clock = globeClocks(doc, nowMs, language);
  const copy = strings.controls;
  const oldEdition = clock.latest !== null && nowMs - clock.latest >= 86_400_000;
  // Two different things: a site that is one saved day, and a shared link to an edition of the live site.
  const day = savedDay === null ? null : utcDay(savedDay);
  const savedView = !day && !!doc?.frozen;
  // On the same clock as the headlines and the Timeline. A phone has room for the day only.
  const moment = clock.latest === null ? "" : formatMoment(clock.latest, pageZone(savedDay));
  const dateLabel = day ? day.short : oldEdition ? <>{moment.slice(0, -6)}<span className={styles.hour}>{moment.slice(-6)}</span></> : null;
  const warning = warnings[0];
  let notice: string | undefined;
  if (savedView) notice = copy.savedView;
  if (warning?.kind === "paused") notice = copy.updatesPaused;
  if (warning?.kind === "failed") notice = copy.refreshFailed;
  if (warning?.kind === "stale") {
    notice = warnings.length > 1 || warning.streams.length > 1 ? copy.bothDelayed
      : warning.streams[0] === "english" ? copy.englishDelayed : copy.translatedDelayed;
  }
  const noticeText = [notice, coverageFailed && copy.coverageFailed].filter(Boolean).join(" · ");
  // A phone shows the age in short from the start. The full text takes a second row there, and the globe
  // moved down for it until the data arrived.
  const plainAge = !noticeText && !cached && !dateLabel;
  // The same state for a phone, in one word where the full one takes more.
  const short = savedView ? copy.savedShort : warning?.kind === "stale" ? copy.delayedShort
    : warning?.kind === "failed" ? copy.refreshFailed : copy.pausedShort;
  return (
    <header ref={ref} className={`${paper.topBar} ${styles.topBar}`}>
      <Link href="/" className={paper.brand} aria-label={strings.brand.home} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        goHome();
      }}>
        <span className={paper.brandMark} aria-hidden="true" />
        <span>{strings.brand.name}</span>
      </Link>
      {children}
      <span className="visually-hidden" role="status">{noticeText}</span>
      <details data-archive={(!day && oldEdition) || undefined} data-saved={savedDay ?? undefined} className={styles.clocks} onKeyDown={event => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          summary.current?.focus({preventScroll: true});
        }
      }}>
        <summary ref={summary} id="data-clock-summary">
        <Badge tone={day || (notice && !savedView) || coverageFailed || cached || (!savedView && (clock.minutes ?? 0) > 45) ? "warning" : "neutral"}>
          {day ? <strong className={styles.saved}>{copy.savedDay}, {copy.notLive}</strong>
            : dateLabel && <span className={styles.archive} aria-hidden="true">{short} · </span>}
          {noticeText && <strong className={styles.clockWarning}>{noticeText}</strong>}
          <span className={plainAge ? styles.longAge : undefined}>{cached && <span className={styles.cached}>{copy.cached} · </span>}{dateLabel ?? (clock.minutes === null ? (doc ? copy.ageMissing : copy.clockMissing) : dataAgeLabel(clock.minutes))}</span>
          {plainAge && <span aria-hidden="true" className={styles.shortAge}>{clock.minutes === null ? "–" : `${clock.minutes} min old`}</span>}
        </Badge>
        </summary>
        <div className={styles.clockDetail} tabIndex={warning || coverageFailed ? 0 : undefined}
          role={warning || coverageFailed ? "region" : undefined} aria-labelledby="data-clock-summary">
          {day && <p><strong>{interpolate(copy.savedHelp, {day: day.long})}</strong></p>}
          {clock.latest !== null && <p>{copy.through} <time dateTime={new Date(clock.latest).toISOString()} title={formatUtc(clock.latest)}>
            {moment}
          </time>, {pageZoneName(savedDay)}</p>}
          {warning && <StateBlocks blocks={warnings} announce={false} onRetry={() => retryFromClock(retry)} onLatest={onLatest} />}
          {coverageFailed && <CoverageWarning cached atLimit={coverage.atLimit} announce={false} onRetry={() => retryFromClock(retryCoverage)} />}
          {!day && <p>{copy.typical.replace("{lag}", clock.stream === "all" ? copy.lagAll : clock.stream === "english" ? copy.lagEnglish : copy.lagTranslated)}</p>}
          {replay && doc ? <p><strong>{readerStrings.replayFilter}</strong> · {collectionRange(coverage.selection,lastDataTime(doc),coverage.hours[0])}. {readerStrings.collectedHelp}</p>
            : <p>{day ? copy.savedClockHelp : copy.clockHelp}</p>}
        </div>
      </details>
    </header>
  );
}
