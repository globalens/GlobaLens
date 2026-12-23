import type {CityTitle} from "@globalens/lens/title-table";
import {StoryGroups} from "../lens/story-groups";
import {placeOf, type SearchIndex} from "./search-index";

/** One report, with the place it is about. Without a town there is only the name of the country or state. */
export interface WorldHit extends CityTitle { place?: {latitude:number; longitude:number}; area?: string }

/** The newest stories, each with its copies. `more` tells that older headlines were not read. */
export interface World { groups: readonly (readonly WorldHit[])[]; more: boolean }

/** What a ring's own list shows. The worldwide list goes on after it, and does not say it again. */
export interface Listed { rows: readonly CityTitle[]; has(row: CityTitle): boolean }

/** The list shows the newest stories. */
export const WORLD_ROWS = 12;
/** One search reads at most this many files of headlines, about 8 kB each. */
const WORLD_FILES = 72;

/** The newest stories of the whole day with these words, wherever they are, by the rule that the list of
 * a place has. Each report keeps its own identity, and the index order stays. */
export async function searchWorld(index:SearchIndex, topic:string, listed?:Listed | null):Promise<World> {
  const [ids, {chunk}] = await Promise.all([index.find(topic), index.places()]);
  const stories = new StoryGroups(), groups = new Map<object,WorldHit[]>(), files = new Set<number>();
  const told = new Set(listed?.rows.map(row => stories.add(row)));
  let at = 0;
  // Copies of one story, or titles that no list shows, can fill the first twelve.
  while (at < ids.length && groups.size < WORLD_ROWS && files.size < WORLD_FILES) {
    const batch = ids.slice(at,at + WORLD_ROWS);
    at += batch.length;
    for (const id of batch) files.add(Math.floor(id / chunk));
    for (const {reports,point,area} of await index.read(batch,topic)) for (const report of reports) {
      const hit = {...report,...(point && {place:placeOf(point)}),...(area?.name && {area:area.name})};
      // One report can name several places. It is listed at the first.
      const story = stories.add(hit);
      if (!story) continue;
      // A copy that stands for the story in another place can come before the one in the ring.
      if (listed?.has(report)) { told.add(story); groups.delete(story); }
      if (told.has(story)) continue;
      const group = groups.get(story);
      if (group) group.push(hit); else groups.set(story,[hit]);
    }
  }
  return {groups:[...groups.values()].slice(0,WORLD_ROWS),more:at < ids.length || groups.size > WORLD_ROWS};
}
