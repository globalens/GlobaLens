import {localityForCap, placeNames} from "./locality";
import { topicMatcher } from "../reader/topic";
import { StoryGroups, type RankedTitle } from "./story-groups";
export type { RankedTitle } from "./story-groups";
import { TITLE_STEP_BYTES, TitleShardRead } from "@globalens/lens";
import { type LensCap } from "@globalens/lens/cap";
import { findSelectedRow, selectPointRows, type SpatialSelection } from "@globalens/lens/selection";
import type { SpatialReader } from "./spatial-reader";
import { decodeCityTitles, decodeAreaTitles, type CityTitle } from "@globalens/lens/title-table";
import { isTitleTemplate } from "./display-title";

import { boundedBody, objectKey, readJson } from "../data/point-window-http";
import { type WindowTitles } from "../data/point-window";

import { TitleCache, type TitleRef as Ref } from "./title-cache";
import { areaCount, type AreaCode } from "./areas";
import type { DecodedPointShard } from "@globalens/lens/point-shard";

export interface TitleEntry {
  data: { points: Pick<DecodedPointShard["points"], "iv" | "key" | "cell" | "lang">; areas?: DecodedPointShard["areas"] };
  titles: WindowTitles;
}
type CitySelection = SpatialSelection & { kind: "city"; cap: LensCap; vectors:Float32Array; iv: Uint32Array; key: Uint32Array };
type Selection = CitySelection | { kind: "area"; area: AreaCode };
interface Group { locator: WindowTitles; selection: Selection; refs?: Ref[] }
export interface LensPage { rows: RankedTitle[]; more: boolean }
type Read = Pick<TitleShardRead, "received" | "read">;

/** An object from the cache costs a step what its download would. So the same presses give the same
 * rows: in a fresh tab, from a full cache and after Back. */
class CachedRead implements Read {
  received = 0;
  readonly #bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.#bytes = bytes; }
  async read(remaining: number) {
    this.received = Math.min(this.received + remaining, this.#bytes.length);
    return this.received === this.#bytes.length ? this.#bytes : null;
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid title reference");
  return value as Record<string, unknown>;
}

function reference(value: unknown, kind: "unit" | "hour" | "index"): Ref {
  const { key, bytes, rows } = object(value);
  const checkedKey = objectKey(key, kind === "unit" ? "titles" : kind === "hour" ? "hourTitles" : "hourIndex");
  if (typeof bytes !== "number" ||
      !Number.isSafeInteger(bytes) || bytes < 1 || typeof rows !== "number" ||
      !Number.isSafeInteger(rows) || rows < 0 || (kind === "index" && rows !== 0)) {
    throw new Error("Invalid title shard reference");
  }
  return { key: checkedKey, bytes, rows };
}

function refsFor(value: unknown, selection: Selection, kind: "unit" | "hour"): Ref[] {
  const index = object(value);
  if (kind === "hour" && index.v !== 1) throw new Error("Unsupported hourly title index");
  if (selection.kind === "area") return index.country == null ? [] : [reference(index.country, kind)];
  const byCell = object(index.cells);
  const refs = new Map<string, Ref>();
  for (const cell of selection.cells) {
    const record = byCell[cell];
    if (record === undefined) continue; // A point can have no title.
    const ref = reference(record, kind);
    refs.set(ref.key, ref);
  }
  return [...refs.values()];
}

export class LensQuery<T extends TitleEntry = TitleEntry> {
  readonly #groups: Group[] = [];
  readonly #reads = new Map<string, Read>();
  readonly #hits = new StoryGroups();
  readonly #base: string;
  readonly #cache: TitleCache | undefined;
  readonly #language: number | null;
  readonly #fetch: typeof fetch;
  readonly #match: ReturnType<typeof topicMatcher>;
  #sharedGroupCount = 0;
  #initialRead = false;
  /** A country or region opened by hand, without a search word. */
  readonly #opened: boolean;
  readonly #areaNames: readonly string[];
  #cityCap: LensCap | null;
  #locality: Awaited<ReturnType<typeof localityForCap>>;
  #group = 0;
  /** What is left of this step's allowance. A step that failed goes on with it. */
  #remaining = TITLE_STEP_BYTES;
  #prepare: ((signal: AbortSignal) => Promise<void>) | null = null;
  #visible = 0;
  #busy = false;

  constructor(base: string, entries: readonly T[], cap: LensCap,
    vectorsFor: (entry: T) => Float32Array, fetcher: typeof fetch = fetch, area?: AreaCode, language: number | null = null, cache?: TitleCache, topic = "", spatial?: SpatialReader, sharedEntryCount = entries.length) {
    this.#cityCap = area ? null : cap;
    this.#opened = !!area && !topic.trim();
    this.#areaNames = area?.name ? placeNames(area.name, area.name) : [];
    this.#match = topicMatcher(topic);
    this.#base = base;
    this.#cache = cache?.base === base ? cache : undefined;
    this.#language = language;
    this.#fetch = fetcher;
    if (area) {
      entries.forEach((entry, index) => {
        if (!areaCount(entry.data.areas, area, language)) return;
        this.#groups.push({locator:entry.titles, selection:{kind:"area",area}});
        if (index < sharedEntryCount) this.#sharedGroupCount++;
      });
      return;
    }
    const columns = entries.map(entry => {
      const {iv, lang, cell} = entry.data.points;
      return {vectors:vectorsFor(entry), iv, lang, cell};
    });
    const accept = (selections: SpatialSelection[]) => {
      selections.forEach((selection, index) => {
        if (!selection.cells.length) return;
        const entry = entries[index] as T;
        const {iv, key} = entry.data.points;
        this.#groups.push({locator:entry.titles, selection:{kind:"city", cap, vectors:vectorsFor(entry), iv, key, ...selection}});
        if (index < sharedEntryCount) this.#sharedGroupCount++;
      });
    };
    if (spatial) {
      this.#prepare = async signal => {
        const selections = await spatial.select(columns, cap, language, signal);
        signal.throwIfAborted();
        accept(selections);
      };
    } else {
      accept(columns.map(part => selectPointRows(part, cap, language)));
    }
  }

  get loadedStories() { return this.#hits.size; }
  has(row: Pick<CityTitle, "iv" | "key">) { return this.#hits.has(row); }
  get leftOut() { return this.#hits.leftOut; }

  #reader(kind: Selection["kind"], ref: Ref): Read {
    let reader = this.#reads.get(ref.key);
    if (!reader) {
      const cached = this.#cache?.get(kind, ref);
      reader = cached ? new CachedRead(cached) : new TitleShardRead(new URL(ref.key, this.#base).href, ref.bytes, this.#fetch);
      this.#reads.set(ref.key, reader);
    }
    return reader;
  }

  #add(rows: CityTitle[], selection?: CitySelection): void {
    for (const row of rows) {
      if (isTitleTemplate(row.title)) continue;
      if (this.#language !== null && row.lang !== this.#language) continue;
      if (!this.#match(row.title,row.gloss?.text)) continue;
      if (selection) {
        const index = findSelectedRow(selection.iv, selection.key, selection.bands, row.iv, row.key);
        if (index < 0) continue;
        const offset = 3 * index;
        const {center} = selection.cap;
        const chord = Math.hypot(
          (selection.vectors[offset] as number) - center[0],
          (selection.vectors[offset+1] as number) - center[1],
          (selection.vectors[offset+2] as number) - center[2],
        );
        const distanceKm = 2 * 6371 * Math.asin(Math.min(1,chord/2));
        this.#hits.add(row, (selection.bands[index] as number) - 1, Math.round(distanceKm));
      } else {
        this.#hits.add(row);
      }
    }
  }

  /** One settle or explicit continuation. Common entries and desktop extras each arrive newest first. */
  async next(signal: AbortSignal): Promise<LensPage> {
    if (this.#busy) throw new Error("Headline query already running");
    this.#busy = true;
    try {
      let page = await this.#step(signal);
      // Its heading promises reports, but one hour of it can be larger than a step. Moving the
      // globe keeps to one step, and so does a search: a word no headline has would read the whole day.
      while (this.#opened && page.more && !page.rows.length) page = await this.#step(signal);
      return page;
    } finally {
      this.#busy = false;
    }
  }

  async #step(signal: AbortSignal): Promise<LensPage> {
    const target = this.#visible + 50;
    signal.throwIfAborted();
    if (this.#prepare) {
      await this.#prepare(signal);
      this.#prepare = null;
    }
    const limit = !this.#initialRead || this.#group < this.#sharedGroupCount ? this.#sharedGroupCount : this.#groups.length;
    while (this.#remaining > 0 && this.#group < limit && this.#hits.size < target) {
      const group = this.#groups[this.#group] as Group;
      if (!group.refs) {
        if (group.locator.kind === "unit") {
          group.refs = refsFor(group.locator.index, group.selection, "unit");
        } else {
          const ref = reference(group.locator.ref, "index");
          if (ref.bytes > TITLE_STEP_BYTES) throw new Error("Hourly title index exceeds the step budget");
          if (ref.bytes > this.#remaining) break;
          let bytes = this.#cache?.get("index", ref);
          if (!bytes) {
            // Fetch decompresses JSON; the producer declares its decoded body length.
            const fetcher = this.#fetch;
            const response = await fetcher(new URL(ref.key, this.#base).href, {
              credentials: "omit", redirect: "error",
              signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
            });
            bytes = await boundedBody(response, this.#remaining);
            signal.throwIfAborted();
            if (bytes.length !== ref.bytes) throw new Error("Incorrect hourly title index length");
          }
          group.refs = refsFor(readJson(bytes), group.selection, "hour");
          this.#remaining -= bytes.length;
          this.#cache?.remember("index", ref, bytes);
        }
      }
      if (!group.refs.length) {
        this.#group++;
        continue;
      }
      // Return immediately usable rows whenever an eligible complete object fits this step.
      const kind = group.selection.kind;
      const fit = group.refs.findIndex(ref => ref.bytes - (this.#reads.get(ref.key)?.received ?? 0) <= this.#remaining);
      const i = Math.max(fit, 0);
      const ref = group.refs[i] as Ref;
      const reader = this.#reader(kind, ref), before = reader.received;
      const bytes = await reader.read(this.#remaining, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
      signal.throwIfAborted();
      const cost = reader.received - before;
      if (!bytes) {
        this.#remaining -= cost;
        break;
      }
      // A complete but corrupt response can be fetched again on Retry, so it costs nothing. Only
      // validated bytes enter the shared cache; partial reads remain private to this query.
      this.#reads.delete(ref.key);
      const selection = group.selection;
      if (selection.kind === "area") {
        this.#add(decodeAreaTitles(bytes, ref.rows).filter(row =>
          row.kind === selection.area.kind && row.code === selection.area.code
        ));
      } else {
        this.#add(decodeCityTitles(bytes, ref.rows), selection);
      }
      this.#cache?.remember(kind, ref, bytes);
      this.#remaining -= cost;
      group.refs.splice(i, 1);
      if (!group.refs.length) this.#group++;
    }
    if (this.#cityCap && this.#hits.size > 0) {
      this.#locality = await localityForCap(this.#cityCap);
      signal.throwIfAborted();
      this.#cityCap = null;
    }
    const ranked = this.#hits.ranked(this.#locality?.city, globalThis.navigator?.languages, this.#locality?.country, this.#locality?.names ?? this.#areaNames);
    const rows = ranked.slice(0, target);
    this.#hits.keep(rows);
    this.#initialRead = true;
    this.#visible = rows.length;
    this.#remaining = TITLE_STEP_BYTES;
    return { rows, more: this.#group < this.#groups.length || rows.length < ranked.length };
  }
}
