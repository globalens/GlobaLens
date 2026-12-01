import { Badge, Chip, dataAgeLabel, LANGS, strings } from "@globalens/ui";
import Link from "next/link";
import { type ReactNode, type Ref, useEffect, useRef } from "react";

import type { NowDoc } from "../data/now";
import { useGlobeStage } from "../globe/provider";
import { languageIndex, SHORTCUT_TAGS } from "../globe/view-state";
import { globeClocks } from "./clocks";
import type { PanelBlock } from "./state";
import { CoverageWarning, StateBlocks } from "./states";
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
  const name = language === null ? null : LANGS[language]?.tag;
  return (
    <div className={styles.languages} role="group" aria-label={copy.languages}
      onFocus={event => event.target.scrollIntoView({block: "nearest", inline: "nearest"})}>
      <Chip keyHint="0" pressed={language === null} onPress={() => selectLanguage(null)}>{copy.all}</Chip>
      {options.map(({tag,index}, i) => <Chip key={tag} keyHint={String(i+1)}
        onPress={() => selectLanguage(index)} pressed={index === language}>
        <abbr title={LANGS[index]?.endonym}>{tag.toUpperCase()}</abbr>
      </Chip>)}
      <select aria-label={copy.more} value={name && !options.some(option => option.index === language) ? name : ""} onChange={event => selectLanguage(languageIndex(event.currentTarget.value))}>
        <option value="" disabled>{copy.more}</option>
        {LANGS.filter(lang => !options.some(option => option.tag === lang.tag)).map(lang => <option key={lang.tag} value={lang.tag} lang={lang.tag} dir={lang.dir}>{lang.endonym}</option>)}
      </select>
    </div>
  );
}

type FeedWarning = Extract<PanelBlock, {kind: "stale" | "paused" | "failed"}>;

export function TopBar({ref, doc, nowMs, cached, children, warnings, retry, coverageFailed, retryCoverage}: {
  ref?: Ref<HTMLElement>; doc: NowDoc | null; nowMs: number; cached: boolean; children?: ReactNode;
  warnings: FeedWarning[]; retry: () => void; coverageFailed: boolean; retryCoverage: () => void;
}) {
  const { language } = useGlobeStage();
  const summary = useRef<HTMLElement>(null);
  function retryFromClock(action: () => void) {
    // A successful update removes its Retry button. Keep focus on the native disclosure.
    summary.current?.focus({preventScroll: true});
    action();
  }
  const clock = globeClocks(doc, nowMs, language);
  const copy = strings.controls;
  const warning = warnings[0];
  let notice: string | undefined;
  if (warning?.kind === "paused") notice = copy.updatesPaused;
  if (warning?.kind === "failed") notice = copy.refreshFailed;
  if (warning?.kind === "stale") {
    notice = warnings.length > 1 || warning.streams.length > 1 ? copy.bothDelayed
      : warning.streams[0] === "english" ? copy.englishDelayed : copy.translatedDelayed;
  }
  const noticeText = [notice, coverageFailed && copy.coverageFailed].filter(Boolean).join(" · ");
  return (
    <header ref={ref} className={styles.topBar}>
      <Link href="/" className={styles.brand} aria-label={strings.brand.home}>
        <span className={styles.brandMark} aria-hidden="true" />
        {strings.brand.name}
      </Link>
      {children}
      <span className="visually-hidden" role="status">{noticeText}</span>
      <details className={styles.clocks} onKeyDown={event => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          summary.current?.focus({preventScroll: true});
        }
      }}>
        <summary ref={summary} id="data-clock-summary">
        <Badge tone={notice || coverageFailed || cached || (clock.minutes ?? 0) > 45 ? "warning" : "neutral"}>
          {noticeText && <strong className={styles.clockWarning}>{noticeText}</strong>}
          <span>{cached && `${copy.cached} · `}{clock.minutes === null ? (doc ? copy.ageMissing : copy.clockMissing) : dataAgeLabel(clock.minutes)}</span>
          <span className={styles.lag}>{copy.typical} {clock.stream === "all" ? copy.lagAll : clock.stream === "english" ? copy.lagEnglish : copy.lagTranslated}</span>
        </Badge>
        </summary>
        <div className={styles.clockDetail} tabIndex={warning || coverageFailed ? 0 : undefined}
          role={warning || coverageFailed ? "region" : undefined} aria-labelledby="data-clock-summary">
          {clock.latest !== null && <p>{copy.through} <time dateTime={new Date(clock.latest).toISOString()}>
            {new Date(clock.latest).toISOString().slice(0,16).replace("T"," ")} UTC
          </time></p>}
          {warning && <StateBlocks blocks={warnings} announce={false} onRetry={() => retryFromClock(retry)} />}
          {coverageFailed && <CoverageWarning cached announce={false} onRetry={() => retryFromClock(retryCoverage)} />}
          <p>{copy.clockHelp}</p>
        </div>
      </details>
    </header>
  );
}
