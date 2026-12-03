import { topicMatcher } from "../reader/topic";
import { StoryGroups, type RankedTitle } from "./story-groups";
export type { RankedTitle } from "./story-groups";
import { TITLE_STEP_BYTES, TitleShardRead } from "@globalens/lens";
import { containsRow, type LensCap } from "@globalens/lens/cap";
import { decodeCityTitles, decodeAreaTitles, type CityTitle } from "@globalens/lens/title-table";

import { boundedBody, objectKey, readJson } from "../data/point-window-http";
import { type WindowTitles } from "../data/point-window";

import { TitleCache, type TitleRef as Ref } from "./title-cache";
import { areaCount, type AreaCode } from "./areas";
import type { DecodedPointShard } from "@globalens/lens/point-shard";

export interface TitleEntry {
  data: { points: Pick<DecodedPointShard["points"], "iv" | "key" | "cell" | "lang">; areas?: DecodedPointShard["areas"] };
  titles: WindowTitles;
}
type Selection = { kind: "city"; hits: Map<string, number>; vectors:Float32Array; cap:LensCap; cells: readonly number[] } | { kind: "area"; area: AreaCode };
interface Group { locator: WindowTitles; selection: Selection; refs?: Ref[] }
export interface LensPage { rows: RankedTitle[]; more: boolean }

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
  readonly #reads = new Map<string, TitleShardRead>();
  readonly #hits = new StoryGroups();
  readonly #base: string;
  readonly #cache: TitleCache | undefined;
  readonly #language: number | null;
  readonly #fetch: typeof fetch;
  readonly #match: ReturnType<typeof topicMatcher>;
  #group = 0;
  #visible = 0;
  #busy = false;

  constructor(base: string, entries: readonly T[], cap: LensCap,
    vectorsFor: (entry: T) => Float32Array, fetcher: typeof fetch = fetch, area?: AreaCode, language: number | null = null, cache?: TitleCache, topic = "") {
    this.#match = topicMatcher(topic);
    this.#base = base;
    this.#cache = cache?.base === base ? cache : undefined;
    this.#language = language;
    this.#fetch = fetcher;
    for (const entry of entries) {
      if (area) {
        if (areaCount(entry.data.areas, area, language)) this.#groups.push({locator:entry.titles, selection:{kind:"area",area}});
        continue;
      }
      const { iv, key, cell, lang } = entry.data.points;
      const vectors = vectorsFor(entry);
      const hits = new Map<string, number>();
      // Prioritize the part of the ring the reader is actually pointing at. Reuse the
      // inclusive spherical cap test, including at the antimeridian and the poles.
      const local = {...cap,chordSquared:Math.min(cap.chordSquared / 9, 4 * Math.sin(75 / (2 * 6371)) ** 2)};
      const nearby = {...cap,chordSquared:Math.min(cap.chordSquared / 2, 4 * Math.sin(450 / (2 * 6371)) ** 2)};
      const proximityByCell = new Map<number,number>();
      const latestByCell = new Map<number, number>();
      for (let i = 0; i < key.length; i++) {
        if ((language === null || lang[i] === language) && containsRow(cap, vectors, i)) {
          const proximity = containsRow(local, vectors, i) ? 0 : containsRow(nearby, vectors, i) ? 1 : 2;
          hits.set(`${iv[i]}/${key[i]}`, i);
          const cellId = cell[i] as number;
          proximityByCell.set(cellId, Math.min(proximity, proximityByCell.get(cellId) ?? 2));
          const interval = iv[i] as number;
          const latest = latestByCell.get(cellId);
          if (latest === undefined || interval > latest) latestByCell.set(cellId, interval);
        }
      }
      if (hits.size) {
        // Hour compaction combines four intervals. Producer rows within an hour arrive oldest first.
        const cells = [...latestByCell].sort((a, b) => (proximityByCell.get(a[0]) ?? 2) - (proximityByCell.get(b[0]) ?? 2) || b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
        this.#groups.push({ locator: entry.titles, selection: { kind: "city", hits, cells, vectors, cap } });
      }
    }
  }

  #reader(ref: Ref): TitleShardRead {
    let reader = this.#reads.get(ref.key);
    if (!reader) {
      reader = new TitleShardRead(new URL(ref.key, this.#base).href, ref.bytes, this.#fetch);
      this.#reads.set(ref.key, reader);
    }
    return reader;
  }

  #add(rows: CityTitle[], selection?: Extract<Selection,{kind:"city"}>): void {
    for (const row of rows) {
      if (this.#language !== null && row.lang !== this.#language) continue;
      if (!this.#match(row.title, row.gloss?.text)) continue;
      if (!selection) {this.#hits.add(row); continue;}
      const hit = selection.hits.get(`${row.iv}/${row.key}`);
      if (hit === undefined) continue;
      const {vectors, cap} = selection;
      const i = 3 * hit;
      const dx = (vectors[i] as number) - cap.center[0];
      const dy = (vectors[i+1] as number) - cap.center[1];
      const dz = (vectors[i+2] as number) - cap.center[2];
      const chordSquared = dx*dx + dy*dy + dz*dz;
      const distance = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(chordSquared) / 2));
      const proximity = distance <= 75 && chordSquared <= cap.chordSquared / 9 ? 0 :
        distance <= 450 && chordSquared <= cap.chordSquared / 2 ? 1 : 2;
      this.#hits.add(row, proximity, Math.round(distance));
    }
  }

  /** One settle or explicit continuation, including title-index bytes. Entries arrive newest first. */
  async next(signal: AbortSignal): Promise<LensPage> {
    if (this.#busy) throw new Error("Headline query already running");
    this.#busy = true;
    let remaining = TITLE_STEP_BYTES;
    const target = this.#visible + 50;
    const read = async (ref: Ref) => {
      const r = this.#reader(ref);
      const before = r.received;
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
      const data = await r.read(remaining, requestSignal);
      remaining -= r.received - before;
      signal.throwIfAborted();
      return data;
    };
    try {
      signal.throwIfAborted();
      while (remaining > 0 && this.#group < this.#groups.length && this.#hits.size < target) {
        const group = this.#groups[this.#group] as Group;
        if (!group.refs) {
          if (group.locator.kind === "unit") {
            group.refs = refsFor(group.locator.index, group.selection, "unit");
          } else {
            const ref = reference(group.locator.ref, "index");
            let bytes = this.#cache?.get("index", ref);
            if (!bytes) {
              // Fetch decompresses JSON; the producer declares its decoded body length.
              if (ref.bytes > TITLE_STEP_BYTES) throw new Error("Hourly title index exceeds the step budget");
              if (ref.bytes > remaining) break;
              const fetcher = this.#fetch;
              const response = await fetcher(new URL(ref.key, this.#base).href, {
                credentials: "omit", redirect: "error",
                signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
              });
              bytes = await boundedBody(response, remaining);
              signal.throwIfAborted();
              if (bytes.length !== ref.bytes) throw new Error("Incorrect hourly title index length");
              remaining -= bytes.length;
            }
            group.refs = refsFor(readJson(bytes), group.selection, "hour");
            this.#cache?.remember("index", ref, bytes);
          }
        }
        if (!group.refs.length) {
          this.#group++;
          continue;
        }
        // Return immediately usable rows whenever an eligible complete object fits this step.
        const kind = group.selection.kind;
        const fit = group.refs.findIndex(ref => this.#cache?.has(kind, ref) || ref.bytes - this.#reader(ref).received <= remaining);
        const i = Math.max(fit, 0);
        const ref = group.refs[i] as Ref;
        const bytes = this.#cache?.get(kind, ref) ?? await read(ref);
        if (!bytes) break;
        // A complete but corrupt response can be fetched again on Retry. Only validated
        // bytes enter the shared cache; partial reads remain private to this query.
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
        group.refs.splice(i, 1);
        if (!group.refs.length) this.#group++;
      }
      const ranked = this.#hits.ranked();
      const rows = ranked.slice(0, target);
      this.#visible = rows.length;
      return { rows, more: this.#group < this.#groups.length || rows.length < ranked.length };
    } finally {
      this.#busy = false;
    }
  }
}
