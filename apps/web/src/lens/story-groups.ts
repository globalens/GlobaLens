import type { CityTitle } from "@globalens/lens/title-table";
import { headlineLanguage, LANGS, langByIndex, publisherUrl, type OutletCopies } from "@globalens/ui";

import {articleUrl, headlineWords, syndicatedKey} from "./story-identity";

export interface RankedTitle extends CityTitle {
  namesPlace?: boolean;
  proximity: number;
  distanceKm?: number;
  copies: number;
  outlets: number;
  languages: readonly number[];
  byOutlet?: readonly OutletCopies[];
}

interface Group {
  representative: CityTitle;
  distanceKm: number | undefined;
  proximity: number;
  count: number;
  languages: Set<number>;
  outlets: Map<string, Omit<OutletCopies,"original"> & { linked?: {row: CityTitle; href: string} }>;
  words: string[];
  anchors: Set<string>;
}

const english = LANGS.findIndex(language => language.tag === "en");

function signature(text: string) {
  const words = headlineWords(text);
  const anchors = new Set(words.slice(2).map((word, i) => words[i] + " " + words[i+1] + " " + word));
  return {words, anchors};
}

function qualifiers(words: string[]): string {
  return words.filter(w => /\p{N}/u.test(w) || /^(?:not|no|never|denies|denied|may|might|could|allegedly|alleged|reportedly|unlikely|formerly|sans|pas|nicht|kein|sin|não|не)$/u.test(w)).join(" ");
}

/** A short appositive can break several trigrams in an otherwise verbatim headline. */
function oneInsertion(a: string[], b: string[]) {
  const shorter = a.length < b.length ? a : b;
  const longer = shorter === a ? b : a;
  const extra = longer.length - shorter.length;
  if (shorter.length < 9 || extra < 1 || extra > Math.min(5, shorter.length / 2)) return false;
  let prefix = 0;
  while (prefix < shorter.length && shorter[prefix] === longer[prefix]) prefix++;
  return shorter.slice(prefix).every((word,i) => word === longer[prefix+i+extra]);
}

function newest(a: CityTitle, b: CityTitle) {
  return b.t - a.t || b.iv - a.iv || b.key - a.key;
}

/** Groups only records joined to the current place, language and time. Every fuzzy match
 * must match the original anchor, so a chain of progressively different titles cannot merge. */
export class StoryGroups {
  readonly #groups = new Set<Group>();
  readonly #identities = new Set<string>();
  readonly #exact = new Map<string, Group>();
  readonly #anchors = new Map<string, Group[]>();

  get size() { return this.#groups.size; }

  add(row: CityTitle, proximity = 0, distanceKm?: number) {
    const id = row.iv + "/" + row.key;
    if (this.#identities.has(id)) return;
    this.#identities.add(id);
    const published = publisherUrl(row.url);
    const href = published?.href;
    const url = articleUrl(published);
    const urlKey = url && "url:" + url;
    const hashKey = "hash:" + row.hash;
    const syndicated = syndicatedKey(row,published);
    const englishTitle = row.lang === english ? row.title : row.gloss && !row.gloss.rough ? row.gloss.text : null;
    const wordsInEnglish = englishTitle && signature(englishTitle).words;
    const glossKey = wordsInEnglish && wordsInEnglish.length >= 8 ? "en:" + wordsInEnglish.join(" ") : null;
    let group = this.#exact.get(hashKey) ?? (urlKey ? this.#exact.get(urlKey) : undefined) ??
      (glossKey ? this.#exact.get(glossKey) : undefined) ?? (syndicated ? this.#exact.get(syndicated) : undefined);
    if (!group) {
      const {words, anchors} = signature(row.title);
      if (words.length >= 7) {
        const candidates = new Map<Group, number>();
        for (const anchor of anchors) {
          for (const item of this.#anchors.get(row.lang + "/" + anchor) ?? []) {
            candidates.set(item, (candidates.get(item) ?? 0) + 1);
          }
        }
        for (const [candidate, shared] of candidates) {
          // Require near-complete overlap on the shorter title as well as comparable lengths.
          const similar = shared >= .82 * Math.min(anchors.size, candidate.anchors.size) &&
            shared >= .68 * Math.max(anchors.size, candidate.anchors.size);
          if ((similar || oneInsertion(words,candidate.words)) &&
              qualifiers(words) === qualifiers(candidate.words)) {
            group = candidate;
            break;
          }
        }
      }
      if (!group) {
        group = {representative:row, proximity, distanceKm, count:0, outlets:new Map(), languages:new Set(), words, anchors};
        this.#groups.add(group);
        if (words.length >= 7) {
          for (const anchor of anchors) {
            const key = row.lang + "/" + anchor;
            const bucket = this.#anchors.get(key) ?? [];
            // A ubiquitous phrase is a poor candidate key. Other distinctive anchors still match.
            if (bucket.length < 32) bucket.push(group);
            this.#anchors.set(key, bucket);
          }
        }
      }
    }
    this.#exact.set(hashKey, group);
    if (urlKey) this.#exact.set(urlKey, group);
    if (glossKey) this.#exact.set(glossKey, group);
    if (syndicated) this.#exact.set(syndicated, group);
    group.count++;
    group.languages.add(row.lang);
    if (proximity < group.proximity || (proximity === group.proximity && newest(row, group.representative) < 0)) {
      group.representative = row;
      group.proximity = proximity;
      group.distanceKm = distanceKm;
    }
    const outlet = row.outlet.trim();
    const previous = group.outlets.get(outlet);
    // Keep the newest usable original per named source. Counts include its other matching rows.
    const linked = outlet && href && url && (!previous?.linked || newest(row, previous.linked.row) < 0)
      ? {row, href} : previous?.linked;
    group.outlets.set(outlet, {
      outlet, count:(previous?.count ?? 0) + 1,
      firstAt:Math.min(previous?.firstAt ?? Infinity, row.t * 60_000),
      ...(linked && {linked}),
    });
  }

  ranked(mentionsPlace?: (text: string) => boolean, preferredLanguages?: readonly string[], mentionsCountry?: (text: string) => boolean): RankedTitle[] {
    const rows = [...this.#groups].map(({representative, proximity, distanceKm, count, languages, outlets}) => ({
      ...representative, proximity, ...(distanceKm !== undefined && {distanceKm}), copies:count - 1, outlets:outlets.size - Number(outlets.has("")),
      languages:[...languages].sort((a,b) => a-b),
      ...(count > 1 && {byOutlet:[...outlets.values()].sort((a,b) =>
        b.count - a.count || a.firstAt - b.firstAt || a.outlet.localeCompare(b.outlet, "en"))
        .map(({linked,...copy}) => linked ? {...copy, original:{href:linked.href, title:linked.row.title,
          ...(linked.row.gloss && {gloss:linked.row.gloss}),
          lang:headlineLanguage(linked.row.title, langByIndex(linked.row.lang)?.tag ?? "und")}} : copy)}),
    }));
    const preferred = new Set(preferredLanguages?.map(tag => tag.toLowerCase().split("-")[0]));
    const ranked = rows.map(row => {
      const mentions = (match?: (text:string) => boolean) =>
        Boolean(match && (match(row.title) || (row.gloss && !row.gloss.rough && match(row.gloss.text))));
      const namesPlace = row.proximity === 0 && mentions(mentionsPlace);
      const evidence = namesPlace ? 2 : Number(mentions(mentionsCountry));
      const tag = headlineLanguage(row.title, langByIndex(row.lang)?.tag ?? "und");
      const readable = preferred.has(tag.split("-")[0]) || (preferred.has("en") && !!row.gloss && !row.gloss.rough);
      return {row:{...row, namesPlace}, evidence, readable, previous:0};
    });
    ranked.sort((a,b) => b.evidence - a.evidence || a.row.proximity - b.row.proximity ||
      b.row.outlets - a.row.outlets || newest(a.row,b.row));

    // Diversify each reading-language tier within the available geographic evidence.
    // A duplicate from a new outlet cannot turn an unsupported map tag into a lead.
    if (preferred.size) {
      const seen = new Map<string, number>();
      for (const item of ranked) {
        const source = [item.evidence, item.readable, item.row.outlet.trim().toLowerCase()].join("/");
        item.previous = seen.get(source) ?? 0;
        seen.set(source, item.previous + 1);
      }
      ranked.sort((a,b) => b.evidence - a.evidence || Number(b.readable) - Number(a.readable) || a.previous - b.previous);
    }
    return ranked.map(item => item.row);
  }
}
