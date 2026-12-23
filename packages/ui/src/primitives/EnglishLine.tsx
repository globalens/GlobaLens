"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { deviceTranslations as store, isKnownForeign, type LanguageState, type TranslationSummary } from "../device-translation";
import { languageName } from "../lang";
import { readerStrings } from "../reader-strings";
import { translationStrings as copy } from "../translation-strings";
import styles from "./english-line.module.css";

export interface Gloss { text: string; rough: boolean }

// Rows report themselves a little before they scroll into view, so a line is usually ready by then.
// The margin has to reach through the newspaper's own scroller, which rootMargin does not.
const nearby = new WeakMap<Element, (near: boolean) => void>();
let observer: IntersectionObserver | undefined;
function watch(element: Element, report: (near: boolean) => void) {
  observer ??= new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) nearby.get(target)?.(isIntersecting);
  }, { rootMargin: "500px 0px", scrollMargin: "500px 0px" } as IntersectionObserverInit);
  nearby.set(element, report);
  observer.observe(element);
  return () => { nearby.delete(element); observer?.unobserve(element); };
}

const fill = (text: string, lang: string) => text.replace("{language}", languageName(lang));

function useLanguage(lang: string): LanguageState {
  return useSyncExternalStore(store.subscribe, () => store.stateOf(lang), () => "checking");
}
export function useEverything() {
  return useSyncExternalStore(store.subscribe, () => store.everything, () => false);
}

function DeviceLine({ title, lang, quiet }: { title: string; lang: string; quiet: boolean }) {
  const line = useSyncExternalStore(store.subscribe, () => store.line(lang, title), () => undefined);
  const progress = useSyncExternalStore(store.subscribe, () => store.progressOf(lang), () => null);
  const state = useLanguage(lang);
  const everything = useEverything();
  const [near, setNear] = useState(false);
  const [asked, setAsked] = useState(false);
  const [chose, setChose] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const followFocus = useRef(false);

  useEffect(() => box.current ? watch(box.current, setNear) : undefined, []);
  useEffect(() => quiet ? undefined : store.present(lang), [lang, quiet]);
  const wanted = line === undefined && (asked || (everything && near));
  useEffect(() => wanted ? store.want(lang, title) : undefined, [wanted, lang, title]);

  // With every headline chosen, a row says what it waits for without being asked.
  const view = line ? "line" : line === null ? "none" : state === "unsupported" ? "unsupported"
    : !asked && !everything ? "offer"
    : state === "pack" || state === "checking" ? everything ? state : "ask" : state;
  // The control that was pressed is replaced by the next step. Keep the keyboard and the screen
  // reader on that step, unless the reader has already moved on.
  useLayoutEffect(() => {
    if (!followFocus.current || !box.current) return;
    if (document.activeElement && document.activeElement !== document.body && !box.current.contains(document.activeElement)) {
      followFocus.current = false;
      return;
    }
    box.current.querySelector<HTMLElement>("[data-next]")?.focus({ preventScroll: true });
    if (view === "line" || view === "none") followFocus.current = false;
  }, [view, everything]);
  const press = useCallback((action: () => void) => () => { followFocus.current = true; action(); }, []);

  // The note above the list says once that this browser has no translator.
  if (view !== "line" && (quiet || !store.supported)) return <span ref={box} />;
  const name = () => fill(copy.getting, lang);
  return <div ref={box} className={styles.english}>
    {asked && <span className={styles.hidden} role="status">{view === "getting" ? name() : view === "line" ? copy.ready : ""}</span>}
    {view === "line" && line && (line.toLocaleLowerCase() === title.trim().toLocaleLowerCase()
      ? <p className={styles.note} tabIndex={-1} data-next={!chose || undefined}>{copy.same}</p>
      : <p className={styles.line} lang="en" dir="ltr" tabIndex={-1} data-next={!chose || undefined}>{line} <small>{copy.mark}</small></p>)}
    {view === "line" && asked && !everything && <button type="button" className={styles.link}
      onClick={press(() => { setChose(true); store.chooseEverything(); })}>{copy.every}</button>}
    {view === "line" && chose && everything && <span className={styles.note} tabIndex={-1} data-next>{copy.everyOn}</span>}
    {view === "offer" && <button type="button" className={styles.link} data-next onClick={press(() => setAsked(true))}>{copy.translate}</button>}
    {view === "ready" && <span className={styles.note} tabIndex={-1} data-next>{copy.translating}</span>}
    {view === "ask" && <>
      <p className={styles.note}>{fill(copy.ask, lang)}</p>
      <button type="button" className={styles.button} data-next onClick={press(() => store.get(lang))}>{copy.agree}</button>
      <button type="button" className={styles.link} onClick={press(() => setAsked(false))}>{copy.decline}</button>
    </>}
    {view === "pack" && <>
      <span className={styles.note}>{copy.needsPack}</span>
      <button type="button" className={styles.button} data-next onClick={press(() => { setAsked(true); store.get(lang); })}>{fill(copy.getPack, lang)}</button>
    </>}
    {view === "getting" && !asked && <span className={styles.note}>{name()}{progress !== null && <> · {progress}%</>}</span>}
    {view === "getting" && asked && <>
      <span className={styles.note} aria-hidden="true">{name()}{progress !== null && <> · {progress}%</>}</span>
      <progress className={styles.progress} aria-label={name()} max={100} {...(progress !== null && { value: progress })} />
      <button type="button" className={styles.link} data-next onClick={press(() => { store.stop(lang); setAsked(false); })}>{copy.stop}</button>
    </>}
    {view === "failed" && <>
      <span className={styles.note} role="status">{fill(copy.failed, lang)}</span>
      <button type="button" className={styles.link} data-next onClick={press(() => store.get(lang))}>{copy.again}</button>
    </>}
    {view === "none" && <>
      <span className={styles.note} role="status">{copy.noResult}</span>
      <button type="button" className={styles.link} data-next onClick={press(() => { setAsked(true); store.retry(lang, title); })}>{copy.again}</button>
    </>}
    {view === "unsupported" && <p className={styles.note}>{fill(copy.noPair, lang)}</p>}
  </div>;
}

/** The English line under a headline: the published one, or one the visitor's browser can make.
 * `quiet` shows a line that exists and offers nothing, for a card that only follows the pointer. */
export function EnglishLine({ title, lang, gloss, quiet = false }: {
  title: string; lang: string; gloss?: Gloss | undefined; quiet?: boolean;
}) {
  if (gloss) return <p className={styles.line} lang="en" dir="ltr">{gloss.text} <small>{gloss.rough ? readerStrings.roughMt : readerStrings.mt}</small></p>;
  if (isKnownForeign(lang)) return <DeviceLine key={lang + title} title={title} lang={lang} quiet={quiet} />;
  // An unconfirmed title in Latin letters may well be English, so it gets no note.
  return !quiet && /^und/i.test(lang) && !/^[\p{sc=Latn}\p{sc=Zyyy}\p{sc=Zinh}]*$/u.test(title)
    ? <p className={styles.note}>{copy.noLanguage}</p> : null;
}

const SHOWN_PACKS = 4;
const nothing: TranslationSummary = { packs: [], failed: [], getting: [], progress: null };
const list = (tags: readonly string[]) => new Intl.ListFormat("en").format(tags.map(languageName));

/** One line above a list with headlines that have no English line. It appears once there is
 * something to choose or, without a translator, to say which browsers have one. */
export function EnglishLinesNote({ className }: { className?: string | undefined }) {
  const { packs, failed, getting, progress } = useSyncExternalStore(store.subscribe, store.summary, () => nothing);
  const everything = useEverything();
  const offered = useSyncExternalStore(store.subscribe, () => store.offered, () => false);
  const supported = useSyncExternalStore(store.subscribe, () => store.supported, () => true);
  // Every control here takes itself away when it is pressed. The sentence it belongs to stays.
  const note = useRef<HTMLSpanElement>(null);
  const press = (action: () => void) => () => { action(); note.current?.focus({ preventScroll: true }); };
  if (supported && !offered) return null;
  return <div className={[styles.every, className].filter(Boolean).join(" ")}>
    <span ref={note} className={styles.said} tabIndex={-1}>{!supported ? copy.noteNoTranslator : everything ? copy.everyOn : copy.note}</span>
    {offered && !everything &&
      <button type="button" className={styles.button} onClick={press(() => store.chooseEverything())}>{copy.every}</button>}
    {everything && getting.length > 0 && <>
      <span>{copy.gettingPacks.replace("{names}", list(getting))}{progress !== null && <> · {progress}%</>}</span>
      <button type="button" className={styles.link} onClick={press(() => { for (const lang of getting) store.stop(lang); })}>{copy.stop}</button>
    </>}
    {everything && packs.length > 0 && <>
      {failed.map(lang => <span key={lang} role="status">{fill(copy.failed, lang)}</span>)}
      <span>{copy.packs}</span>
      {packs.slice(0, SHOWN_PACKS).map(lang =>
        <button key={lang} type="button" className={styles.button} onClick={press(() => store.get(lang))}>{fill(copy.getPack, lang)}</button>)}
      {packs.length > SHOWN_PACKS && <span>{copy.otherPacks.replace("{count}", String(packs.length - SHOWN_PACKS))}</span>}
    </>}
    {everything && <button type="button" className={styles.link} onClick={press(() => store.chooseOne())}>{copy.everyOff}</button>}
  </div>;
}
