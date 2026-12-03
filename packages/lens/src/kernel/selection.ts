import type { LensCap } from "./cap";

export interface SpatialColumns {
  vectors: Float32Array;
  iv: Uint32Array;
  lang: Uint8Array;
  cell: Uint8Array;
}

export interface SpatialSelection {
  /** 0 outside the selection, 1 local, 2 nearby, 3 elsewhere inside the ring. */
  bands: Uint8Array;
  /** Occupied H3 base cells, ordered by nearest band, latest interval, then cell number. */
  cells: Uint8Array;
}

const LOCAL_CHORD = 4 * Math.sin(75 / (2 * 6371)) ** 2;
const NEARBY_CHORD = 4 * Math.sin(450 / (2 * 6371)) ** 2;
const CELL_COUNT = 122;

/** Evaluate one squared chord per eligible row, using the inclusive boundaries of containsRow. */
export function selectPointRows(columns: SpatialColumns, cap: LensCap, language: number | null): SpatialSelection {
  const { vectors, iv, lang, cell } = columns;
  if (vectors.length !== 3 * iv.length || lang.length !== iv.length || cell.length !== iv.length) {
    throw new RangeError("Unequal point column lengths");
  }
  const bands = new Uint8Array(iv.length);
  const best = new Uint8Array(CELL_COUNT);
  const latest = new Uint32Array(CELL_COUNT);
  const cells: number[] = [];
  const [cx, cy, cz] = cap.center;
  const local = Math.min(cap.chordSquared / 9, LOCAL_CHORD);
  const nearby = Math.min(cap.chordSquared / 2, NEARBY_CHORD);
  for (let row = 0; row < iv.length; row++) {
    if (language !== null && lang[row] !== language) continue;
    const offset = 3 * row;
    const dx = (vectors[offset] as number) - cx;
    const dy = (vectors[offset + 1] as number) - cy;
    const dz = (vectors[offset + 2] as number) - cz;
    const chord = dx * dx + dy * dy + dz * dz;
    if (!(chord <= cap.chordSquared)) continue;
    const band = chord <= local ? 1 : chord <= nearby ? 2 : 3;
    const id = cell[row] as number;
    const interval = iv[row] as number;
    bands[row] = band;
    if (!best[id]) cells.push(id);
    if (!best[id] || band < (best[id] as number)) best[id] = band;
    if (interval > (latest[id] as number)) latest[id] = interval;
  }
  cells.sort((a, b) => (best[a] as number) - (best[b] as number)
    || (latest[b] as number) - (latest[a] as number) || a - b);
  return { bands, cells: Uint8Array.from(cells) };
}

// Point shards are immutable. Reuse the identity order across unrelated caps and languages.
const orders = new WeakMap<Uint32Array, { iv: Uint32Array; order: Uint32Array | null }>();

function identityOrder(iv: Uint32Array, key: Uint32Array): Uint32Array | null {
  const cached = orders.get(key);
  if (cached?.iv === iv) return cached.order;
  const compare = (a: number, b: number) => (iv[a] as number) - (iv[b] as number)
    || (key[a] as number) - (key[b] as number) || a - b;
  let order: Uint32Array | null = null;
  for (let row = 1; row < iv.length; row++) {
    if (compare(row - 1, row) <= 0) continue;
    order = Uint32Array.from({ length: iv.length }, (_, index) => index).sort(compare);
    break;
  }
  orders.set(key, { iv, order });
  return order;
}

/** Last matching wire row for an exact (interval, article) identity, or -1. */
export function findSelectedRow(
  iv: Uint32Array, key: Uint32Array, bands: Uint8Array, interval: number, article: number,
): number {
  const order = identityOrder(iv, key);
  let lo = 0;
  let hi = iv.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = order?.[mid] ?? mid;
    if ((iv[row] as number) < interval || (iv[row] === interval && (key[row] as number) <= article)) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1; i >= 0; i--) {
    const row = order?.[i] ?? i;
    if (iv[row] !== interval || key[row] !== article) break;
    if (bands[row]) return row;
  }
  return -1;
}
