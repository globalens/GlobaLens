import { containsRow, type LensCap } from "@globalens/lens/cap";

export type Coordinates = { latitude: number; longitude: number };
type Batch = { vectors: Float32Array; languages: Uint8Array };

export function formatCoordinates(latitude: number, longitude: number): string {
  return `${Math.abs(latitude).toFixed(2)}° ${latitude < 0 ? "S" : "N"} ${Math.abs(longitude).toFixed(2)}° ${longitude < 0 ? "W" : "E"}`;
}

export function coordinatesAt(vectors: Float32Array, row: number): Coordinates {
  const x = (vectors[row * 3] as number), y = (vectors[row * 3 + 1] as number), z = (vectors[row * 3 + 2] as number);
  return {longitude: Math.atan2(y, x) * 180 / Math.PI, latitude: Math.atan2(z, Math.hypot(x,y)) * 180 / Math.PI};
}

/** Inputs are validated, normalized vectors already used for the dots and the Lens.
 * Maximizing the dot product finds the nearest spherical point in a single pass. */
export function nearestNewsPoint(batches: readonly Batch[], anchor: Coordinates, language: number | null, outside?: LensCap): Coordinates | null {
  const lat = anchor.latitude * Math.PI / 180, lon = anchor.longitude * Math.PI / 180;
  const x = Math.cos(lat)*Math.cos(lon), y = Math.cos(lat)*Math.sin(lon), z = Math.sin(lat);
  let best = -Infinity;
  let winner: {batch: Batch; row: number} | null = null;
  for (const batch of batches) {
    const {vectors, languages} = batch;
    for (let row = 0; row < languages.length; row++) {
      if (language !== null && language !== languages[row]) continue;
      if (outside && containsRow(outside, vectors, row)) continue;
      const i = 3 * row;
      const score = (vectors[i] as number) * x + (vectors[i+1] as number) * y + (vectors[i+2] as number) * z;
      if (score > best) { best = score; winner = {batch, row}; }
    }
  }
  return winner && coordinatesAt(winner.batch.vectors, winner.row);
}

/** A ring with fewer reports than this has next to no news. */
export const FEW_REPORTS = 10;
/** A town with this many has some. */
export const TOWN_REPORTS = 25;
const step = (axis: number) => Math.round((axis + 1) * 32767);
/** For a ring with next to no news: the nearest town outside it that has real news, and how much. */
export function newsTown(batches: readonly Batch[], cap: LensCap, language: number | null): (Coordinates & {reports: number}) | null {
  let here = 0;
  const towns = new Map<number, {reports: number; vectors: Float32Array; row: number}>();
  for (const {vectors, languages} of batches) {
    for (let row = 0; row < languages.length; row++) {
      if (language !== null && language !== languages[row]) continue;
      if (containsRow(cap, vectors, row) && ++here >= FEW_REPORTS) return null;
    }
  }
  if (!here) return null;
  for (const {vectors, languages} of batches) {
    for (let row = 0; row < languages.length; row++) {
      if (language !== null && language !== languages[row] || containsRow(cap, vectors, row)) continue;
      const at = 3 * row;
      const key = (step(vectors[at] as number) * 131072 + step(vectors[at + 1] as number)) * 131072 + step(vectors[at + 2] as number);
      const town = towns.get(key);
      if (town) town.reports++;
      else towns.set(key, {reports:1, vectors, row});
    }
  }
  const [x, y, z] = cap.center;
  let best = -Infinity, winner: {reports: number; vectors: Float32Array; row: number} | null = null;
  for (const town of towns.values()) {
    if (town.reports < TOWN_REPORTS) continue;
    const {vectors, row} = town;
    const score = (vectors[3 * row] as number) * x + (vectors[3 * row + 1] as number) * y + (vectors[3 * row + 2] as number) * z;
    if (score > best) { best = score; winner = town; }
  }
  return winner && {...coordinatesAt(winner.vectors, winner.row), reports:winner.reports};
}
