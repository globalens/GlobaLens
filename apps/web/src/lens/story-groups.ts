import type { CityTitle } from "@globalens/lens/title-table";
import { headlineLanguage, LANGS, langByIndex, publisherUrl, type OutletCopies } from "@globalens/ui";

import type {Coordinates} from "../globe/news-point";
import {addedWords, eventMarks, eventStem, headlineCore, isPageName, mainPart, markWeight, sameEvent, turned, wording} from "./story-identity";
import {articleUrl, headlineWords} from "./syndicated";

export interface RankedTitle extends CityTitle {
  namesPlace?: boolean;
  proximity: number;
  distanceKm?: number;
  /** Where it is, for a report whose hour the map has not loaded. */
  place?: Coordinates;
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

// A big event fills a place's list in many different words. Of every eight rows, at most two may tell it.
const SCREEN = 8;
const PER_EVENT = 2;
// Rows further down keep their order.
const LOOK = 200;
const LISTED = 6 * SCREEN;
const MANY_OUTLETS = 10;

interface Told { shown: number }

/** Frequent words that stand beside another word each time, so that no second word is in half of
 * their headlines. A place's name does that, in a spelling the site doesn't know. An event's own word
 * brings others along, even when it is the name of the person it happened to. */
function loneWords(rows: readonly {marks: readonly string[]; outlet: string}[], usedBy: ReadonlyMap<string, ReadonlySet<string>>): Set<string> {
  const often = Math.max(4, new Set(rows.map(row => row.outlet)).size / 6);
  const lone = new Set<string>();
  for (const [mark, users] of usedBy) {
    if (users.size < often) continue;
    const beside = new Map<string, number>();
    let headlines = 0;
    for (const {marks} of rows) if (marks.includes(mark)) {
      headlines++;
      for (const other of marks) if (other !== mark) beside.set(other, (beside.get(other) ?? 0) + 1);
    }
    if (Math.max(0, ...beside.values()) < headlines / 2) lone.add(mark);
  }
  return lone;
}

/** The event each row tells, as far as its words show it. */
function eventsOf(rows: readonly {marks: readonly string[]; outlet: string; outlets: number}[]): Told[] {
  // Counted by outlet, because one outlet can put its own name in every title.
  const usedBy = new Map<string, Set<string>>();
  for (const {marks, outlet} of rows) for (const mark of marks) {
    const users = usedBy.get(mark);
    if (users) users.add(outlet); else usedBy.set(mark, new Set([outlet]));
  }
  const lone = loneWords(rows, usedBy);
  const weigh = (mark: string) => lone.has(mark) ? markWeight(mark) / 2 : markWeight(mark);
  const sizes = rows.map(({marks}) => marks.reduce((sum,mark) => sum + weigh(mark), 0));
  const events: Told[] = [];
  const byMark = new Map<string, number[]>();
  rows.forEach(({marks, outlets}, row) => {
    const shared = new Map<number, {all: number; often: number}>();
    for (const mark of marks) {
      const others = byMark.get(mark);
      const weight = weigh(mark);
      const often = Number(weight === 1 && (usedBy.get(mark)?.size ?? 0) >= 3);
      for (const other of others ?? []) {
        const have = shared.get(other) ?? {all:0, often:0};
        have.all += weight;
        have.often += often;
        shared.set(other, have);
      }
      if (others) others.push(row); else byMark.set(mark, [row]);
    }
    let event: Told | undefined;
    let best = 0;
    for (const [other, {all, often}] of shared) {
      const alike = sameEvent(all, Math.min(sizes[row] as number, sizes[other] as number));
      // Two words that keep returning in this list are its big event. That is a weaker sign: a word
      // that returns alone or a pair of characters doesn't give it, and it can't hold back a story
      // that many outlets carry.
      const score = alike ? 100 + all : often >= 2 && outlets < MANY_OUTLETS ? all : 0;
      if (score > best) [best, event] = [score, events[other]];
    }
    events.push(event ?? {shown:0});
  });
  return events;
}

/** The same rows in a new order: the third row about an event waits until other stories have had
 * their turn. A wrong guess only moves a row down, so shared words are enough to tell.
 * `above` are the rows on the page already, and `rows` go below them. */
function manyStories<T extends {marks: () => string[]; row: {outlet: string; outlets: number}}>(rows: readonly T[], above: readonly T[]): T[] {
  const last = above.slice(1 - SCREEN);
  const events = eventsOf([...last, ...rows.slice(0,LOOK)].map(item => ({marks:item.marks(), outlet:item.row.outlet, outlets:item.row.outlets})));
  const screen = events.splice(0,last.length);
  for (const told of screen) told.shown++;
  const waiting = [...events.keys()];
  const ordered: number[] = [];
  while (waiting.length && ordered.length < (above.length ? LOOK : LISTED)) {
    // When nothing else is left to tell, the event goes on.
    const [row] = waiting.splice(Math.max(0, waiting.findIndex(at => (events[at] as Told).shown < PER_EVENT)),1) as [number];
    const event = events[row] as Told;
    event.shown++;
    ordered.push(row);
    screen.push(event);
    // The opening counts its rows in eights. A row added later counts with the seven above it.
    if (screen.length === SCREEN) for (const told of screen.splice(0, above.length ? 1 : SCREEN)) told.shown--;
  }
  return [...[...ordered, ...waiting].map(at => rows[at] as T), ...rows.slice(LOOK)];
}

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
  /** The rows on the page, from the top down, each by the hash of its title. */
  readonly #kept = new Set<string>();
  /** The latest report left out because its title only names a page. */
  leftOut: CityTitle | null = null;

  get size() { return this.#groups.size; }

  /** Whether this report was added, by itself or as a copy. */
  has({iv, key}: Pick<CityTitle, "iv" | "key">) { return this.#identities.has(iv + "/" + key); }

  /** These rows are on the page now. Each keeps its title and its place there, and later ones go below. */
  keep(rows: readonly RankedTitle[]) {
    for (const {hash} of rows) this.#kept.add(hash);
  }

  /** Gives the story that the report belongs to, the same object for each of its copies. */
  add(found: CityTitle & {place?: Coordinates}, proximity = 0, distanceKm?: number): object | null {
    const id = found.iv + "/" + found.key;
    if (this.#identities.has(id)) return null;
    this.#identities.add(id);
    if (isPageName(found)) { this.leftOut = found; return null; }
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
    if (!this.#kept.has(group.representative.hash) &&
        (proximity < group.proximity || (proximity === group.proximity && newest(row, group.representative) < 0))) {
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
      ...(previous && previous.firstAt <= row.t * 60_000 ? {firstAt:previous.firstAt, collected:previous.collected}
        : {firstAt:row.t * 60_000, collected:row.t === row.iv * 15 || undefined}),
      ...(linked && {linked}),
    });
    return group;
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

  ranked(mentionsPlace?: (text: string) => boolean, preferredLanguages?: readonly string[], mentionsCountry?: (text: string) => boolean,
    placeNames: readonly string[] = []): RankedTitle[] {
    const ownNames = new Set(placeNames.flatMap(name => wording(name,"und")).map(eventStem));
    const rows = [...this.#groups].map(({representative, proximity, distanceKm, count, languages, outlets, first}) => ({first, row:{
      ...representative, proximity, ...(distanceKm !== undefined && {distanceKm}), copies:count - 1, outlets:outlets.size - Number(outlets.has("")),
      languages:[...languages].sort((a,b) => a-b),
      ...(count > 1 && {byOutlet:[...outlets.values()].sort((a,b) =>
        b.count - a.count || a.firstAt - b.firstAt || a.outlet.localeCompare(b.outlet, "en"))
        .map(({linked,...copy}) => linked ? {...copy, original:{href:linked.href, title:linked.row.title,
          ...(linked.row.gloss && {gloss:linked.row.gloss}),
          lang:headlineLanguage(linked.row.title, langByIndex(linked.row.lang)?.tag ?? "und")}} : copy)}),
    }}));
    const preferred = new Set(preferredLanguages?.map(tag => tag.toLowerCase().split("-")[0]));
    const ranked = rows.map(({first,row}) => {
      const mentions = (match?: (text:string) => boolean) =>
        Boolean(match && (match(row.title) || (row.gloss && !row.gloss.rough && match(row.gloss.text))));
      const namesPlace = row.proximity === 0 && mentions(mentionsPlace);
      const namesCountry = mentions(mentionsCountry);
      const tag = headlineLanguage(row.title, langByIndex(row.lang)?.tag ?? "und");
      const readable = preferred.has(tag.split("-")[0]) || (preferred.has("en") && !!row.gloss && !row.gloss.rough);
      return {row:{...row, namesPlace}, supported:namesPlace || namesCountry, readable, previous:0, marks:() => eventMarks(first.words, ownNames)};
    });
    const byPlace = (a: typeof ranked[number], b: typeof ranked[number]) => Number(b.row.namesPlace) - Number(a.row.namesPlace);
    ranked.sort((a,b) => byPlace(a,b) || a.row.proximity - b.row.proximity || b.row.outlets - a.row.outlets ||
      Number(b.supported) - Number(a.supported) || newest(a.row,b.row));

    // Diversify each reading-language tier within the available geographic evidence.
    // A duplicate from a new outlet cannot turn an unsupported map tag into a lead.
    if (preferred.size) {
      const seen = new Map<string, number>();
      for (const item of ranked) {
        const source = [item.row.namesPlace, item.readable, item.row.outlet.trim().toLowerCase()].join("/");
        item.previous = seen.get(source) ?? 0;
        seen.set(source, item.previous + 1);
      }
      ranked.sort((a,b) => byPlace(a,b) || Number(b.readable) - Number(a.readable) || a.previous - b.previous);
    }
    if (this.#kept.size) {
      const items = new Map(ranked.map(item => [item.row.hash, item]));
      const above = [...this.#kept].flatMap(hash => items.get(hash) ?? []);
      return [...above, ...manyStories(ranked.filter(item => !this.#kept.has(item.row.hash)), above)].map(item => item.row);
    }
    // The first row is the one a visitor reads: it names the city or the country, if it can in a
    // language they know. A country's name is weak evidence for a city, so it moves no other row.
    const readableLead = ranked.findIndex(item => item.readable && item.supported);
    const lead = readableLead < 0 ? ranked.findIndex(item => item.supported) : readableLead;
    if (lead > 0) ranked.unshift(...ranked.splice(lead,1));
    return manyStories(ranked,[]).map(item => item.row);
  }
}
