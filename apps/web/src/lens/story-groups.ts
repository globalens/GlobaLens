import type { CityTitle } from "@globalens/lens/title-table";
import { LANGS, langByIndex, publisherUrl, type OutletCopies } from "@globalens/ui";

export interface RankedTitle extends CityTitle {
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

function articleUrl(url: URL | null): string | null {
  if (!url || url.pathname === "/") return null;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

const english = LANGS.findIndex(language => language.tag === "en");

function headlineWords(text: string) {
  return text.slice(0, 768).normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** Some syndicated editions append their own masthead to an otherwise identical title.
 * Require independent agreement from the outlet hostname, article slug and reported minute. */
function syndicatedKey(row:CityTitle, url:URL | null) {
  if (!url || row.title.length > 768) return null;
  const parts = /^(.+) [-–—|] ([A-Za-z]+(?:[ -][A-Za-z]+){1,5})$/u.exec(row.title);
  if (!parts) return null;
  const host = url.hostname.replace(/^www\./,"");
  if (row.outlet.toLowerCase().replace(/^www\./,"") !== host) return null;
  const label = host.split(".")[0]?.replaceAll("-","");
  const masthead = (parts[2] as string).toLowerCase().split(/[ -]/);
  // A matching geographic suffix alone can distinguish regional editions.
  if (!masthead.some(word => /^(news|daily|weekly|press|post|tribune|sun|telegram|gazette|chronicle|journal|herald)$/.test(word))) return null;
  const last = masthead.at(-1) ?? "";
  // Masthead in full, or its leading initials followed by a whole word.
  if (last.length < 3 || (label !== masthead.join("") &&
      label !== masthead.slice(0,-1).map(word => word[0]).join("") + last)) return null;
  const headline = parts[1] as string;
  const words = headlineWords(headline);
  const slug = url.pathname.replace(/\/$/,"").split("/").at(-1) ?? "";
  if (words.length < 7 || slug !== words.join("-")) return null;
  return "syndicated:" + JSON.stringify([row.lang,row.t,url.pathname,url.search,headline]);
}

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

  ranked(mentionsPlace?: (text: string) => boolean): RankedTitle[] {
    const rows = [...this.#groups].map(({representative, proximity, distanceKm, count, languages, outlets}) => ({
      ...representative, proximity, ...(distanceKm !== undefined && {distanceKm}), copies:count - 1, outlets:outlets.size - Number(outlets.has("")),
      languages:[...languages].sort((a,b) => a-b),
      ...(count > 1 && {byOutlet:[...outlets.values()].sort((a,b) =>
        b.count - a.count || a.firstAt - b.firstAt || a.outlet.localeCompare(b.outlet, "en"))
        .map(({linked,...copy}) => linked ? {...copy, original:{href:linked.href, title:linked.row.title,
          lang:langByIndex(linked.row.lang)?.tag ?? "und"}} : copy)}),
    }));
    const named = new Set(mentionsPlace ? rows.filter(row => row.proximity === 0 &&
      (mentionsPlace(row.title) || (row.gloss && !row.gloss.rough && mentionsPlace(row.gloss.text)))) : []);
    return rows.sort((a,b) => a.proximity - b.proximity || Number(named.has(b)) - Number(named.has(a)) ||
      b.outlets - a.outlets || newest(a,b));
  }
}
