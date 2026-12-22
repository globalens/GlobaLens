import {headlineLanguageLabel} from "../headline-language";
import { directionOf } from "../lang";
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
  now: number;
  timeZone?: string | undefined;
  lead?: boolean;
  mentionLabel?: boolean;
  selected?: boolean;
  distanceKm?: number | undefined;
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
export function ListRow({ title, lang, href, outlet, at, now, timeZone, copies, onCopiesOpen, lead, mentionLabel, selected, distanceKm, languages, gloss, onHighlight, mapPending, onMap }: ListRowProps) {
  const dir = directionOf(lang);
  const distance = distanceKm === undefined ? undefined : distanceKm === 0 ? "<1 km" : "≈" + distanceKm.toLocaleString() + " km";
  const mapLabel = <><span aria-hidden="true">◎ </span>{distance ? readerStrings.map + " · " + distance : readerStrings.onMap}</>;
  const link = publisherUrl(href)?.href;
  const label = copies && copiesLabel(copies.copies, copies.outlets, copies.byOutlet?.some(source => !source.outlet));
  const original = dir === "auto" || lang.startsWith("und-") ? <bdi>{title}</bdi> : title;
  return (
    <li className={styles.row} data-remote-mention={mentionLabel && distanceKm !== undefined && distanceKm > 150 || undefined} data-long-lead={lead && title.length > 120 || undefined} data-map-selected={selected || undefined}
      onPointerEnter={event => {if (event.pointerType === "mouse") onHighlight?.(true);}}
      onPointerLeave={() => onHighlight?.(false)}
      onFocus={() => onHighlight?.(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onHighlight?.(false); }}>
      {mentionLabel && <span className={styles.lead}>{readerStrings.mappedMentions}</span>}
      {lead && <span className={styles.lead}>{readerStrings.lead}</span>}
      {link ? (
        <a className={styles.title} lang={lang} dir={dir} href={link} target="_blank" rel="noopener noreferrer">
          {original}
        </a>
      ) : (
        <span className={styles.title} lang={lang} dir={dir}>
          {original}
        </span>
      )}
      <EnglishLine title={title} lang={lang} gloss={gloss} />
      <div className={styles.meta}>
        <span className={styles.lang} title={lang.startsWith("und-") ? readerStrings.scriptOnly : undefined}>{headlineLanguageLabel(lang)}</span>
        <bdi>{outlet}</bdi>
        <bdi>
          <Time at={at} now={now} timeZone={timeZone} />
        </bdi>
        {onMap ? <button className={styles.locate} type="button" onClick={event => onMap(event.currentTarget)} title={readerStrings.mappedDistance} aria-label={[readerStrings.map,distance].filter(Boolean).join(" · ") + ". " + readerStrings.onMap}>
          {mapLabel}
        </button> : mapPending && <button className={styles.locate} type="button" disabled data-pending>{mapLabel}</button>}
        {link && (
          <span className={styles.out} aria-hidden="true">
            ↗
          </span>
        )}
      </div>
      {copies && (copies.byOutlet ? (
        <details className={styles.disclosure} onToggle={event => {
          if (event.currentTarget.open) onCopiesOpen?.();
        }}>
          <summary className={styles.copies}><span>{label}</span></summary>
          <div className={styles.breakdown}>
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
                    {source.count > 1 ? strings.headlines.earliest : strings.headlines.time} <bdi>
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
        </details>
      ) : <span className={styles.copies}>{label}</span>)}
    </li>
  );
}
