import type {CityTitle} from "@globalens/lens/title-table";
import {publisherUrl} from "@globalens/ui";
import {articleUrl, syndicatedKey} from "../lens/syndicated";
import {placeOf, type SearchIndex} from "./search-index";

/** One report, with the place it is about. Without a town there is only the name of the country or state. */
export interface WorldHit extends CityTitle { place?: {latitude:number; longitude:number}; area?: string }

/** The list shows the newest ones. */
export const WORLD_ROWS = 12;

/** Keep the index order and every source's own replay identity. */
export function groupWorldHits(rows: readonly WorldHit[]) {
  const groups: WorldHit[][] = [];
  const copies = new Map<string, WorldHit[]>();
  for (const row of rows) {
    const url = publisherUrl(row.url);
    const {title, outlet, lang} = row;
    const keys = [row.lang + "/" + row.hash, syndicatedKey({title,outlet,lang},url), articleUrl(url)].filter(key => key !== null);
    let group = keys.map(key => copies.get(key)).find(found => found);
    if (!group) {group = []; groups.push(group);}
    // One report can name several places.
    if (!group.some(other => other.iv === row.iv && other.key === row.key)) group.push(row);
    for (const key of keys) copies.set(key,group);
  }
  return groups;
}

/** The newest headlines of the whole day with these words, wherever they are. */
export async function searchWorld(index:SearchIndex, topic:string):Promise<{hits:WorldHit[]; more:boolean}> {
  const ids = await index.find(topic);
  for (let at = 0; at < ids.length; at += WORLD_ROWS) {
    const found = await index.read(ids.slice(at,at + WORLD_ROWS),topic);
    // Titles that no list shows are left out. There can be twelve in a row of those.
    if (found.length) return {more:at + WORLD_ROWS < ids.length, hits:found.flatMap(({reports,point,area}) => reports.map(row =>
      ({...row,...(point && {place:placeOf(point)}),...(area?.name && {area:area.name})})))};
  }
  return {hits:[],more:false};
}
