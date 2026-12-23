import {createLensCap, decodeUnitVectors, type LensCap} from "@globalens/lens/cap";
import type {CityTitle} from "@globalens/lens/title-table";
import {publisherUrl} from "@globalens/ui";
import {boundedBody, readJson} from "../data/point-window-http";
import type {AreaCode} from "../lens/areas";
import {isTitleTemplate} from "../lens/display-title";
import {isPageName} from "../lens/story-identity";
import {searchWords, topicMatcher} from "./topic";

/** One title about one place: the reports that carry it, newest first. */
export interface Found {
  reports: CityTitle[];
  /** Where it is, as on the wire. A headline that names only a country or a state has an area instead. */
  point?: readonly [number, number, number];
  area?: Area;
}
export interface Area extends AreaCode { count: number; name?: string }
interface Places {
  chunk: number;
  parts: number;
  /** The first headline of each one-degree square, and one more that ends the last. */
  starts: number[];
  squares: number[];
  areas: (Area & {start: number})[];
}
interface Range { from: number; to: number }

const WAIT_MS = 12_000;
// A square's corner is at most this far from its middle.
const HALF_SQUARE = Math.SQRT1_2 * Math.PI / 180;

const whole = (value: unknown, most = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= most;

export function bucket(word: string, parts: number) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(word)) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0) % parts;
}

function readPlaces(value: unknown): Places {
  const {v, chunk, parts, squares, areas} = (value ?? {}) as Record<string, unknown>;
  if (v !== 3 || !whole(chunk) || !chunk || !whole(parts) || !parts || !Array.isArray(squares) || squares.length % 2 ||
      !squares.every(n => whole(n)) || !Array.isArray(areas)) throw new Error("Invalid search places");
  const result: Places = {chunk, parts, starts:[0], squares:[], areas:[]};
  let next = 0;
  for (let i = 0; i < squares.length; i += 2) {
    result.squares.push(squares[i] as number);
    result.starts.push(next += squares[i + 1] as number);
  }
  for (const area of areas as unknown[]) {
    const [kind, code, count, name] = Array.isArray(area) ? area as unknown[] : [];
    if ((kind !== 1 && kind !== 2 && kind !== 5) || typeof code !== "string" || !whole(count) ||
        (name !== null && typeof name !== "string")) throw new Error("Invalid search area");
    result.areas.push({kind, code, count, start:next, ...(name && {name})});
    next += count;
  }
  return result;
}

function readFound(value: unknown, places: Places): Found {
  const [title, lang, hash, place, reports] = Array.isArray(value) ? value as unknown[] : [];
  if (typeof title !== "string" || !whole(lang, 255) || typeof hash !== "string" || !Array.isArray(reports) || !reports.length) {
    throw new Error("Invalid search result");
  }
  const rows = reports.map((report: unknown): CityTitle => {
    const [iv, key, t, outlet, url, gloss] = Array.isArray(report) ? report as unknown[] : [];
    const [text, model, rough] = Array.isArray(gloss) ? gloss as unknown[] : [];
    if (!whole(iv, 0xffffffff) || !whole(key, 0xffffffff) || !whole(t) || typeof outlet !== "string" ||
        (url !== null && (typeof url !== "string" || !publisherUrl(url))) ||
        (gloss !== undefined && (typeof text !== "string" || !text || text.length > 600 ||
          typeof model !== "string" || !model || model.length > 180 || typeof rough !== "boolean"))) {
      throw new Error("Invalid search result");
    }
    return {iv, key, t, lang, title, hash, outlet, url,
      ...(gloss !== undefined && {gloss:{text:text as string, source:"mt" as const, model:model as string, rough:rough as boolean}})};
  });
  if (whole(place) && places.areas[place]) return {reports:rows, area:places.areas[place]};
  if (!Array.isArray(place) || place.length !== 3 || !place.every(n => Number.isInteger(n) && Math.abs(n as number) <= 32767)) {
    throw new Error("Invalid search result");
  }
  return {reports:rows, point:place as [number, number, number]};
}

/** The words of every headline of the day (apps/jobs/reader/search.py). The words stay in the browser: the
 * files asked for show only which part of the index each word falls in. */
export class SearchIndex {
  readonly #files = new Map<string, Promise<unknown>>();
  readonly #root: string;
  readonly #fetch: typeof fetch;
  constructor(root: string, fetcher: typeof fetch = (...request) => fetch(...request)) {
    this.#root = root;
    this.#fetch = fetcher;
  }

  /** The files never change, so each is read once. One that failed can be asked for again. */
  #read(file: string): Promise<unknown> {
    let reading = this.#files.get(file);
    if (!reading) {
      reading = this.#fetch(new URL(file, this.#root), {signal:AbortSignal.timeout(WAIT_MS), credentials:"omit", redirect:"error"})
        .then(async response => readJson(await boundedBody(response, 1_000_000)));
      reading.catch(() => this.#files.delete(file));
      this.#files.set(file, reading);
    }
    return reading;
  }

  #places: Promise<Places> | null = null;
  places() {
    this.#places ??= this.#read("places.json").then(readPlaces).catch((error: unknown) => {
      this.#places = null;
      throw error;
    });
    return this.#places;
  }

  /** The numbers of the headlines that have all of these words, newest first. */
  async find(topic: string): Promise<number[]> {
    const words = searchWords(topic);
    if (!words.length) return [];
    const {parts} = await this.places();
    const lists = await Promise.all(words.map(async word => {
      const page = await this.#read("terms-" + bucket(word, parts) + ".json");
      if (!page || typeof page !== "object" || Array.isArray(page)) throw new Error("Invalid search words");
      const ids: unknown = Object.hasOwn(page, word) ? (page as Record<string, unknown>)[word] : [];
      if (!Array.isArray(ids) || !ids.every(id => whole(id))) throw new Error("Invalid search words");
      return ids;
    }));
    lists.sort((a, b) => a.length - b.length);
    const others = lists.slice(1).map(ids => new Set(ids));
    return (lists[0] ?? []).filter(id => others.every(ids => ids.has(id)));
  }

  /** The headlines with these numbers, in the same order. The index knows which words a headline has, but
   * not where they stand, so the whole rule for `topic` is asked here. Titles that the lists never show
   * are left out too. */
  async read(ids: readonly number[], topic: string): Promise<Found[]> {
    const matches = topicMatcher(topic);
    const places = await this.places();
    const rows = await Promise.all(ids.map(async id => {
      const page = await this.#read("rows-" + Math.floor(id / places.chunk) + ".json");
      return readFound(Array.isArray(page) ? page[id % places.chunk] : null, places);
    }));
    return rows.filter(({reports}) => reports[0] && matches(reports[0].title, ...reports.map(({gloss}) => gloss?.text)) &&
      !isTitleTemplate(reports[0].title) && !isPageName(reports[0]));
  }
}

let last: {root: string; index: SearchIndex} | null = null;
/** The ring, the lists of the countries and the worldwide list ask the same index. */
export function searchIndex(root: string) {
  if (last?.root !== root) last = {root, index:new SearchIndex(root)};
  return last.index;
}

const inside = (ids: readonly number[], ranges: readonly Range[]) => {
  const marks = new Uint8Array(Math.max(0, ...ranges.map(range => range.to)));
  for (const {from, to} of ranges) marks.fill(1, from, to);
  return ids.filter(id => marks[id]);
};

/** The headlines in the squares that a ring touches. Their exact places decide which are in it. */
export function nearRing(ids: readonly number[], {squares, starts}: Places, cap: LensCap) {
  const radius = 2 * Math.asin(Math.min(1, Math.sqrt(cap.chordSquared) / 2)) + HALF_SQUARE;
  const reach = radius >= Math.PI ? Infinity : 4 * Math.sin(radius / 2) ** 2;
  return inside(ids, squares.flatMap((square, i) => {
    const {center} = createLensCap(square % 360 - 179.5, Math.floor(square / 360) - 89.5, 0);
    const chord = center.reduce((sum, value, axis) => sum + (value - (cap.center[axis] as number)) ** 2, 0);
    return chord <= reach ? {from:starts[i] as number, to:starts[i + 1] as number} : [];
  }));
}

export function inArea(ids: readonly number[], {areas}: Places, {kind, code}: AreaCode) {
  const area = areas.find(area => area.kind === kind && area.code === code);
  return area ? inside(ids, [{from:area.start, to:area.start + area.count}]) : [];
}

/** The place of a headline, in degrees. */
export function placeOf([x, y, z]: readonly [number, number, number]) {
  return {longitude:Math.atan2(y, x) * 180 / Math.PI, latitude:Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI};
}

export const vectorsOf = (points: readonly (readonly [number, number, number])[]) => {
  const axis = (n: 0 | 1 | 2) => Int16Array.from(points, point => point[n]);
  return decodeUnitVectors(axis(0), axis(1), axis(2));
};
