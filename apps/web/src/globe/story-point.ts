import type { CityTitle } from "@globalens/lens/title-table";
import type { TitleEntry } from "../lens/query";
import type { CoverageEntry } from "./coverage";
import type { Coordinates } from "./news-point";

export type StoryId = Pick<CityTitle, "iv" | "key">;
/** A row of the list, with its place if the day's index told it. */
export type ListedStory = StoryId & {place?: Coordinates};
/** A listed headline whose hour is not loaded. Its place is known, and the hour can be opened. */
export type UnloadedStory = StoryId & {place: Coordinates};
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
