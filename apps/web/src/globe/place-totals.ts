// One light per place. A window holds up to 300,000 reports, but far fewer places.
import { vectorsFor, type CoverageEntry } from "./coverage";
import { placeRoom } from "./place-room";

export interface PlaceTotals {
  /** Every place's exact quantized position, as one number. */
  keys: Float64Array;
  reports: Uint32Array;
  /** Unit vectors, in the frame that the Lens cap uses. */
  vectors: Float32Array;
  /** Distance from each place to the next one, in radians. */
  room: Float32Array;
  /** Where to find one report of each place: its entry and its row there. */
  entry: Uint16Array;
  row: Uint32Array;
  most: number;
}

export function totalPlaces(entries: readonly CoverageEntry[], language: number | null): PlaceTotals {
  const index = new Map<number, number>();
  const keys: number[] = [], reports: number[] = [], entry: number[] = [], row: number[] = [];
  entries.forEach(({data:{points}}, at) => {
    const {x, y, z, lang} = points;
    for (let i = 0; i < x.length; i++) {
      if (language !== null && lang[i] !== language) continue;
      const key = (((x[i] as number) + 32768) * 65536 + (y[i] as number) + 32768) * 65536 + (z[i] as number) + 32768;
      const place = index.get(key);
      if (place !== undefined) { reports[place] = (reports[place] as number) + 1; continue; }
      index.set(key, keys.length);
      keys.push(key);
      reports.push(1);
      entry.push(at);
      row.push(i);
    }
  });
  const vectors = new Float32Array(3 * keys.length);
  let most = 0;
  for (let place = 0; place < keys.length; place++) {
    const from = 3 * (row[place] as number);
    vectors.set(vectorsFor(entries[entry[place] as number] as CoverageEntry).subarray(from, from + 3), 3 * place);
    most = Math.max(most, reports[place] as number);
  }
  return {keys:Float64Array.from(keys), reports:Uint32Array.from(reports), vectors, room:placeRoom(vectors),
    entry:Uint16Array.from(entry), row:Uint32Array.from(row), most};
}
