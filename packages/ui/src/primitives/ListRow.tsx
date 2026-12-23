"use client";

import { useId, useState } from "react";

import {headlineLanguageLabel} from "../headline-language";
import { directionOf, languageName } from "../lang";
import { copiesLabel, strings } from "../strings";
import { readerStrings } from "../reader-strings";
import { publisherUrl } from "../publisher-url";
import { EnglishLine, type Gloss } from "./EnglishLine";
import { Time } from "./Time";
import styles from "./list-row.module.css";

export interface OutletCopies {
  outlet: string;
  count: number;
  /** Earliest publication or interval time among the matching loaded identities, in milliseconds. */
  firstAt: number;
  /** The outlet gave no time, and `firstAt` is when GDELT collected the report. */
  collected?: true | undefined;
  original?: { href: string; title: string; lang: string; gloss?: Gloss | undefined };
}

export interface ListRowProps {
  /** The original title. Untrusted text: React renders it as a text node, never as markup. */
  title: string;
  /** BCP 47; the title's `dir` follows from it, `auto` only when it is unknown (Q6). */
  lang: string;
  href: string;
  outlet: string;
  at: number;
  /** The outlet gave no time, and `at` is when GDELT collected the report. */
  collected?: boolean | undefined;
  now: number;
  timeZone?: string | undefined;
  lead?: boolean;
  mentionLabel?: boolean;
  selected?: boolean;
  distanceKm?: number | undefined;
  /** The town the report mentions, where that is not the place in the heading. */
  place?: string | undefined;
  /** Languages (primary subtags) that need no label for this reader. */
  readerLanguages?: readonly string[] | undefined;
  languages?: readonly string[] | undefined;
  gloss?: Gloss | undefined;
  onHighlight?: ((active:boolean) => void) | undefined;
  /** The map is still starting. Its button takes its space now, so the row does not grow later. */
  mapPending?: boolean;
  onMap?: ((button: HTMLButtonElement) => void) | undefined;
  onCopiesOpen?: (() => void) | undefined;
  copies?: { copies: number; outlets: number; byOutlet?: readonly OutletCopies[] | undefined } | undefined;
}

/** One headline: the whole title is the link out; outlet and time sit in <bdi>. */
export function ListRow({ title, lang, href, outlet, at, collected, now, timeZone, copies, onCopiesOpen, lead, mentionLabel, selected, distanceKm, place, readerLanguages, languages, gloss, onHighlight, mapPending, onMap }: ListRowProps) {
  const dir = directionOf(lang);
  const [open, setOpen] = useState(false);
  const breakdown = useId(), name = useId(), pin = useId();
  const language = readerLanguages?.includes(lang.split("-")[0] ?? lang) ? null
    : lang.startsWith("und-") ? headlineLanguageLabel(lang) : languageName(lang);
  const link = publisherUrl(href)?.href;
  const label = copies && copiesLabel(copies.copies, copies.outlets, copies.byOutlet?.some(source => !source.outlet));
  const original = dir === "auto" || lang.startsWith("und-") ? <bdi>{title}</bdi> : title;
  return (
    <li className={styles.row} data-remote-mention={mentionLabel && distanceKm !== undefined && distanceKm > 150 || undefined} data-first-mention={mentionLabel || undefined} data-long-lead={lead && title.length > 120 || undefined} data-map-selected={selected || undefined}
      onPointerEnter={event => {if (event.pointerType === "mouse") onHighlight?.(true);}}
      onPointerLeave={() => onHighlight?.(false)}
      onFocus={() => onHighlight?.(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onHighlight?.(false); }}>
      {mentionLabel && <span className={styles.lead}>{readerStrings.mappedMentions}</span>}
      {link ? (
        <a id={name} className={styles.title} lang={lang} dir={dir} href={link} target="_blank" rel="noopener noreferrer">
          {original}
        </a>
      ) : (
        <span id={name} className={styles.title} lang={lang} dir={dir}>
          {original}
        </span>
      )}
      <EnglishLine title={title} lang={lang} gloss={gloss} />
      <div className={styles.meta}>
        <p>
          <bdi>{outlet}</bdi>
          <bdi>{collected && strings.headlines.collected + " "}<Time at={at} now={now} timeZone={timeZone} /></bdi>
          {place && <bdi>{readerStrings.mentions.replace("{place}", place)}</bdi>}
          {language && <span title={lang.startsWith("und-") && language !== readerStrings.unconfirmed ? readerStrings.scriptOnly : undefined}>{language}</span>}
          {copies && (copies.byOutlet ? <button type="button" className={styles.copies} aria-expanded={open} aria-controls={breakdown}
            onClick={() => { setOpen(!open); if (!open) onCopiesOpen?.(); }}>{label}</button> : <span>{label}</span>)}
        </p>
        {(onMap || mapPending) && <button id={pin} aria-labelledby={`${pin} ${name}`} className={styles.locate} type="button" disabled={!onMap} data-pending={!onMap || undefined} data-show-on-map
          onClick={event => onMap?.(event.currentTarget)} title={readerStrings.onMap} aria-label={readerStrings.onMap}>
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 17.5s5.5-5.2 5.5-9.3a5.5 5.5 0 0 0-11 0c0 4.1 5.5 9.3 5.5 9.3Z" /><circle cx="10" cy="8.2" r="1.9" /></svg>
        </button>}
      </div>
      {copies?.byOutlet && (
        <div id={breakdown} className={styles.breakdown} hidden={!open}>
          <div>{strings.headlines.loadedCopies}</div>
          {languages && languages.length > 1 && <p>{languages.length} {readerStrings.inLanguages} · <bdi>{languages.join(", ")}</bdi></p>}
          <dl>
            {copies.byOutlet.map(source => {
              const original = source.original;
              const href = publisherUrl(original?.href)?.href;
              const dir = directionOf(original?.lang ?? "und");
              return <div key={source.outlet} className={styles.source}>
                <dt>{source.outlet ? <bdi>{source.outlet}</bdi> : strings.headlines.missingOutlet}</dt>
                <dd>{source.count > 1 && <>{strings.headlines.matches.replace("{count}", source.count.toLocaleString())} · </>}
                  {source.count > 1 ? source.collected ? strings.headlines.firstCollected : strings.headlines.earliest
                    : source.collected ? strings.headlines.collected : strings.headlines.time} <bdi>
                  <Time at={source.firstAt} now={now} timeZone={timeZone} />
                </bdi>
                  {href && original && <a className={styles.sourceLink} href={href} lang={original.lang} dir={dir}
                    target="_blank" rel="noopener noreferrer">{dir === "auto" || original.lang.startsWith("und-") ? <bdi>{original.title}</bdi> : original.title}</a>}
                  {original && original.title !== title && <EnglishLine title={original.title} lang={original.lang} gloss={original.gloss} />}
                </dd>
              </div>;
            })}
          </dl>
        </div>
      )}
    </li>
  );
}
