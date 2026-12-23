import type {LensCap} from "@globalens/lens/cap";
import {selectPointRows} from "@globalens/lens/selection";
import type {CityTitle} from "@globalens/lens/title-table";
import {inArea, nearRing, placeOf, vectorsOf, type SearchIndex} from "../reader/search-index";
import type {AreaCode} from "./areas";
import {localityForCap, placeNames} from "./locality";
import type {LensPage} from "./query";
import {StoryGroups} from "./story-groups";

const PAGE = 50;
/** Files read at once, about 8 kB each. The headlines of one place share them. */
const FILES = 24;
/** After this many reads without a match the list says so, and waits for a press. The index does not know
 * the languages, so a rare one would otherwise read every file of a common word. */
const PATIENCE = 3;

/** The headlines of a ring or an area with some words, from the index of the whole day. The same rows
 * as LensQuery, without reading an hour of titles for each few that match. */
export class TopicQuery {
  readonly #index: SearchIndex;
  readonly #hits = new StoryGroups();
  readonly #cap: LensCap;
  readonly #area: AreaCode | undefined;
  readonly #language: number | null;
  readonly #topic: string;
  #ids: number[] | null = null;
  #at = 0;
  #chunk = 1;
  #visible = 0;
  #locality: Awaited<ReturnType<typeof localityForCap>> | undefined;

  constructor(index: SearchIndex, topic: string, cap: LensCap, area: AreaCode | undefined, language: number | null) {
    this.#index = index;
    this.#topic = topic;
    this.#cap = cap;
    this.#area = area;
    this.#language = language;
  }

  /** The next headlines, as many as a page can use from as many files as one read takes. */
  #batch(ids: readonly number[]): number[] {
    const files = new Set<number>(), batch: number[] = [];
    for (let i = this.#at; i < ids.length && batch.length < PAGE; i++) {
      const id = ids[i] as number;
      files.add(Math.floor(id / this.#chunk));
      if (files.size > FILES) break;
      batch.push(id);
    }
    return batch;
  }

  get loadedStories() { return this.#hits.size; }
  has(row: Pick<CityTitle, "iv" | "key">) { return this.#hits.has(row); }

  async next(signal: AbortSignal): Promise<LensPage> {
    if (!this.#ids) {
      const [ids, places] = await Promise.all([this.#index.find(this.#topic), this.#index.places()]);
      this.#chunk = places.chunk;
      this.#ids = this.#area ? inArea(ids, places, this.#area) : nearRing(ids, places, this.#cap);
    }
    signal.throwIfAborted();
    const target = this.#visible + PAGE;
    // One read is a page. Reading goes on only while nothing is found: by language, or beside the ring.
    for (let read = 0; this.#at < this.#ids.length && (read === 0 || (this.#hits.size <= this.#visible && read < PATIENCE)); read++) {
      const batch = this.#batch(this.#ids);
      const found = await this.#index.read(batch, this.#topic);
      signal.throwIfAborted();
      this.#at += batch.length;
      if (this.#area) {
        for (const row of found.flatMap(({reports}) => reports)) {
          if (this.#language === null || row.lang === this.#language) this.#hits.add(row);
        }
        continue;
      }
      const near = found.flatMap(({reports, point}) => point ? [{reports, point}] : []);
      const vectors = vectorsOf(near.map(({point}) => point)), none = near.map(() => 0);
      const {bands} = selectPointRows({vectors, iv:Uint32Array.from(none), cell:Uint8Array.from(none),
        lang:Uint8Array.from(near, ({reports}) => reports[0]?.lang ?? 0)}, this.#cap, this.#language);
      near.forEach(({reports}, i) => {
        if (!bands[i]) return;
        const chord = Math.hypot(...this.#cap.center.map((value, axis) => (vectors[3 * i + axis] as number) - value));
        const place = placeOf(near[i]?.point as [number, number, number]);
        for (const row of reports) this.#hits.add({...row, place}, (bands[i] as number) - 1, Math.round(2 * 6371 * Math.asin(Math.min(1, chord / 2))));
      });
    }
    if (!this.#area && this.#hits.size && this.#locality === undefined) {
      this.#locality = await localityForCap(this.#cap);
      signal.throwIfAborted();
    }
    const names = this.#area?.name ? placeNames(this.#area.name, this.#area.name) : [];
    const ranked = this.#hits.ranked(this.#locality?.city, globalThis.navigator?.languages, this.#locality?.country, this.#locality?.names ?? names);
    const rows = ranked.slice(0, target);
    this.#hits.keep(rows);
    this.#visible = rows.length;
    return {rows, more:this.#at < this.#ids.length || rows.length < ranked.length};
  }
}
