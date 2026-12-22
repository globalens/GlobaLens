import type { CityTitle } from "@globalens/lens/title-table";
import { createLensCap } from "@globalens/lens/cap";
import { LensQuery, type TitleEntry } from "../lens/query";
import { TitleCache } from "../lens/title-cache";
import { vectorsFor, type CoverageEntry } from "./coverage";
import { coordinatesAt } from "./news-point";

export type StoryId = Pick<CityTitle, "iv" | "key">;
export type StoryPoint = {entry: CoverageEntry; row: number};
export const storyId = ({entry, row}: StoryPoint): StoryId => ({iv:entry.data.points.iv[row] as number, key:entry.data.points.key[row] as number});

export function findStoryPoint<T extends TitleEntry>(entries: readonly T[], id: StoryId): {entry: T; row: number} | null {
  for (const entry of entries) {
    const {key, iv} = entry.data.points;
    for (let row = key.indexOf(id.key); row !== -1; row = key.indexOf(id.key, row + 1)) {
      if (iv[row] === id.iv) return {entry, row};
    }
  }
  return null;
}

/** Limit the standard verified title-shard path to the picked identity and cell. A dot can
 * legitimately have no published title. Never substitute a nearby story for that dot. */
export function pointTitleQuery(base: string, {entry, row}: StoryPoint, cache: TitleCache, fetcher: typeof fetch = fetch) {
  const {iv, key, lang, cell} = entry.data.points;
  const vectors = vectorsFor(entry).subarray(row*3, row*3+3);
  const {longitude, latitude} = coordinatesAt(vectors, 0);
  const point = {titles:entry.titles, data:{points:{iv:iv.subarray(row,row+1), key:key.subarray(row,row+1),
    lang:lang.subarray(row,row+1), cell:cell.subarray(row,row+1)}}};
  return new LensQuery(base, [point], createLensCap(longitude, latitude, 0.0001), () => vectors, fetcher, undefined, null, cache);
}
