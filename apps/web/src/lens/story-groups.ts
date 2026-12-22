import type { CityTitle } from "@globalens/lens/title-table";
import { headlineLanguage, LANGS, langByIndex, publisherUrl, type OutletCopies } from "@globalens/ui";

import {addedWords, articleUrl, headlineCore, headlineWords, isPageName, mainPart, turned, wording} from "./story-identity";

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
  /** The first title's own words, place and time. Every later wording is held against these. */
  first: {words: string[]; main: ReturnType<typeof mainPart>; outlet: string; iv: number; distanceKm: number | undefined};
}

const english = LANGS.findIndex(language => language.tag === "en");

// A wording is only the same story when it is reported nearby and within a day.
const DAY = 96;
const NEARBY_KM = 150;

const phrases = (words: string[]) => new Set(words.slice(1).map((word,i) => words[i] + " " + word));

function newest(a: CityTitle, b: CityTitle) {
  return b.t - a.t || b.iv - a.iv || b.key - a.key;
}

/** Groups only records joined to the current place, language and time. Every near-identical
 * wording must match its group's first title, so a chain of progressively different titles cannot merge. */
export class StoryGroups {
  readonly #groups = new Set<Group>();
  readonly #identities = new Set<string>();
  readonly #exact = new Map<string, Group>();
  readonly #phrases = new Map<string, Group[]>();
  /** The latest report left out because its title only names a page. */
  leftOut: CityTitle | null = null;

  get size() { return this.#groups.size; }

  add(found: CityTitle, proximity = 0, distanceKm?: number) {
    const id = found.iv + "/" + found.key;
    if (this.#identities.has(id)) return;
    this.#identities.add(id);
    if (isPageName(found)) { this.leftOut = found; return; }
    // Some outlets state a time that lies ahead. Nothing was published after GDELT collected it.
    const row = found.t > found.iv * 15 ? {...found, t:found.iv * 15} : found;
    const published = publisherUrl(row.url);
    const href = published?.href;
    const url = articleUrl(published);
    const urlKey = url && "url:" + url;
    const hashKey = "hash:" + row.hash;
    const englishTitle = row.lang === english ? row.title : row.gloss && !row.gloss.rough ? row.gloss.text : null;
    const wordsInEnglish = englishTitle && headlineWords(englishTitle);
    const glossKey = wordsInEnglish && wordsInEnglish.length >= 8 ? "en:" + wordsInEnglish.join(" ") : null;
    let group = this.#exact.get(hashKey) ?? (urlKey ? this.#exact.get(urlKey) : undefined) ??
      (glossKey ? this.#exact.get(glossKey) : undefined);
    if (!group) {
      const tag = langByIndex(row.lang)?.tag ?? "und";
      const core = headlineCore(row);
      const words = wording(core, tag);
      const first = {words, main:mainPart(row,tag), outlet:row.outlet.trim(), iv:row.iv, distanceKm};
      group = this.#sameWording(first, turned(core,tag), row.lang);
      if (!group) {
        group = {representative:row, proximity, distanceKm, count:0, outlets:new Map(), languages:new Set(), first};
        this.#groups.add(group);
        for (const phrase of phrases(words)) {
          const key = row.lang + "/" + phrase;
          const bucket = this.#phrases.get(key) ?? [];
          // A ubiquitous phrase finds too much. Other, distinctive phrases still match.
          if (bucket.length < 32) bucket.push(group);
          this.#phrases.set(key, bucket);
        }
      }
    }
    this.#exact.set(hashKey, group);
    if (urlKey) this.#exact.set(urlKey, group);
    if (glossKey) this.#exact.set(glossKey, group);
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

  /** The group whose first title is this one, up to a few added words. The closest wins. */
  #sameWording({words, main, outlet, iv, distanceKm}: Group["first"], turnedWords: string[] | null, lang: number): Group | undefined {
    const candidates = new Map<Group, number>();
    for (const phrase of phrases(words)) {
      for (const group of this.#phrases.get(lang + "/" + phrase) ?? []) candidates.set(group, (candidates.get(group) ?? 0) + 1);
    }
    let best: Group | undefined;
    let fewest = Infinity;
    for (const [group, shared] of candidates) {
      const {first} = group;
      if (shared < Math.min(words.length, first.words.length) / 3 || Math.abs(first.iv - iv) > DAY ||
          Math.abs((first.distanceKm ?? 0) - (distanceKm ?? 0)) > NEARBY_KM) continue;
      // One outlet's titles can share a long slogan behind different short headlines.
      const sameMain = main && main.text === first.main?.text && (outlet !== first.outlet || (main.leads && first.main.leads));
      const added = sameMain ? 0 :
        addedWords(words, first.words) ?? (turnedWords && addedWords(turnedWords, first.words));
      if (added !== null && added < fewest) [best, fewest] = [group, added];
    }
    return best;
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
      // The place decides the order, but the first row is the one a visitor reads. It gives way
      // to the next that names the city or the country in a language they know.
      const lead = ranked[0]?.readable === false ? ranked.findIndex(item => item.readable && item.evidence > 0) : -1;
      if (lead > 0) ranked.unshift(...ranked.splice(lead,1));
    }
    return ranked.map(item => item.row);
  }
}
