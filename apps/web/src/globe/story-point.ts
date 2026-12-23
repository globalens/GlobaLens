import type { CityTitle } from "@globalens/lens/title-table";
import type { TitleEntry } from "../lens/query";
import { vectorsFor, type CoverageEntry } from "./coverage";
import { coordinatesAt, type Coordinates } from "./news-point";

export type StoryId = Pick<CityTitle, "iv" | "key">;
/** A row of the list, with its place if the day's index told it. */
export type ListedStory = CityTitle & {place?: Coordinates};
/** A listed headline that needs no loaded hour: its place and its words are known. */
export type UnloadedStory = CityTitle & {place: Coordinates};
export type StoryPoint = {entry: CoverageEntry; row: number};
export type Light = StoryPoint | UnloadedStory;
export const storyId = (light: Light): StoryId => "place" in light ? {iv:light.iv, key:light.key}
  : {iv:light.entry.data.points.iv[light.row] as number, key:light.entry.data.points.key[light.row] as number};
export const lightPlace = (light: Light): Coordinates => "place" in light ? light.place : coordinatesAt(vectorsFor(light.entry), light.row);

export function findStoryPoint<T extends TitleEntry>(entries: readonly T[], id: StoryId): {entry: T; row: number} | null {
  for (const entry of entries) {
    const {key, iv} = entry.data.points;
    for (let row = key.indexOf(id.key); row !== -1; row = key.indexOf(id.key, row + 1)) {
      if (iv[row] === id.iv) return {entry, row};
    }
  }
  return null;
}
