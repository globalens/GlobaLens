import {boundedBody, readJson} from "../data/point-window-http";
import {publisherUrl} from "@globalens/ui";
import {isTitleTemplate} from "../lens/display-title";
import {articleUrl, syndicatedKey} from "../lens/story-identity";

export interface WorldHit {
  gloss?: {text:string;model:string;rough:boolean};
  title:string; outlet:string; url:string | null; language:number; latitude:number; longitude:number; iv:number; key:number;
}

/** Keep the index order and every source's own replay identity. */
export function groupWorldHits(rows: readonly WorldHit[]) {
  const groups: WorldHit[][] = [];
  const copies = new Map<string, WorldHit[]>();
  for (const row of rows) {
    const url = publisherUrl(row.url);
    const article = articleUrl(url);
    const wire = syndicatedKey({title:row.title,outlet:row.outlet,lang:row.language},url);
    let group = (wire && copies.get(wire)) || (article && copies.get(article));
    if (!group) {group = []; groups.push(group);}
    group.push(row);
    if (wire) copies.set(wire,group);
    if (article) copies.set(article,group);
  }
  return groups;
}
function terms(text:string) {
  const words = text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"").match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.flatMap(word => word.length > 1 && /^[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]+$/u.test(word) ?
    Array.from({length:word.length-1},(_,i) => word.slice(i,i+2)) : [word]))];
}
export function bucket(word:string) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(word)) hash = Math.imul(hash ^ byte,0x01000193);
  return hash & 255;
}
function hit(row:unknown):row is WorldHit {
  if (!row || typeof row !== "object") return false;
  const r = row as Record<string,unknown>;
  const gloss = r.gloss as Partial<NonNullable<WorldHit["gloss"]>> | null;
  const validGloss = gloss === undefined || (gloss && typeof gloss === 'object' &&
    typeof gloss.text === 'string' && gloss.text.length > 0 && gloss.text.length <= 600 &&
    typeof gloss.model === 'string' && gloss.model.length > 0 && gloss.model.length <= 180 && typeof gloss.rough === 'boolean');
  return !!validGloss && typeof r.title === "string" && typeof r.outlet === "string" &&
    (r.url === null || (typeof r.url === "string" && publisherUrl(r.url) !== null)) &&
    typeof r.latitude === "number" && Math.abs(r.latitude) <= 90 &&
    typeof r.longitude === "number" && Math.abs(r.longitude) <= 180 &&
    Number.isSafeInteger(r.language) && typeof r.iv === "number" && Number.isInteger(r.iv) && r.iv >= 0 && r.iv <= 0xffffffff &&
    typeof r.key === "number" && Number.isInteger(r.key) && r.key >= 0 && r.key <= 0xffffffff;
}

/** Intersect term postings before reading any display rows. The words stay in the browser. The files
 * asked for show which of 256 groups each word falls in. */
export async function searchWorld(root:string, query:string, signal:AbortSignal, fetcher:typeof fetch = fetch) {
  const words = terms(query);
  if (!words.length) return [];
  const read = async (file:string):Promise<unknown> => {
    const response = await fetcher(new URL(file,root),{signal,credentials:"omit",redirect:"error"});
    return readJson(await boundedBody(response, 1_000_000));
  };
  const pages = new Map<number,Promise<unknown>>();
  const postings = await Promise.all(words.map(async word => {
    const part = bucket(word);
    if (!pages.has(part)) pages.set(part,read("terms-"+part+".json"));
    const page = await pages.get(part);
    if (!page || typeof page !== "object" || Array.isArray(page)) throw new Error("Invalid topic partition");
    const ids:unknown = Object.hasOwn(page,word) ? (page as Record<string,unknown>)[word] : [];
    if (!Array.isArray(ids) || !ids.every(id => Number.isSafeInteger(id) && id >= 0)) throw new Error("Invalid topic postings");
    return ids as number[];
  }));
  postings.sort((a,b) => a.length-b.length);
  const other = postings.slice(1).map(ids => new Set(ids));
  const ids = (postings[0] ?? []).filter(id => other.every(set => set.has(id))).slice(0, 12);
  const chunks = new Map<number,Promise<unknown>>();
  const result: WorldHit[] = [];
  for (const id of ids) {
    const part = Math.floor(id/64);
    if (!chunks.has(part)) chunks.set(part,read("rows-"+part+".json"));
    const data = await chunks.get(part);
    if (!Array.isArray(data) || !hit(data[id%64])) throw new Error("Invalid topic result");
    const row = data[id%64] as WorldHit;
    if (!isTitleTemplate(row.title)) result.push(row);
  }
  return result;
}
