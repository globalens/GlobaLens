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
