import { createLensCap } from "@globalens/lens/cap";
import { LensQuery } from "../lens/query";
import type { TitleCache } from "../lens/title-cache";
import { vectorsFor } from "./coverage";
import { coordinatesAt } from "./news-point";
import type { StoryPoint } from "./story-point";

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
