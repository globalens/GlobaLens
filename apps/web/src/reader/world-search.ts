import {boundedBody, readJson} from "../data/point-window-http";

export interface WorldHit {
  title:string; outlet:string; url:string | null; language:number; latitude:number; longitude:number; iv:number; key:number;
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
  return typeof r.title === "string" && typeof r.outlet === "string" &&
    (r.url === null || (typeof r.url === "string" && /^https?:\/\//i.test(r.url))) &&
    typeof r.latitude === "number" && Math.abs(r.latitude) <= 90 &&
    typeof r.longitude === "number" && Math.abs(r.longitude) <= 180 &&
    Number.isSafeInteger(r.language) && Number.isSafeInteger(r.iv) && Number.isSafeInteger(r.key);
}

/** Intersect term postings before reading any display rows. No search string leaves the browser. */
export async function searchWorld(root:string, query:string, signal:AbortSignal, fetcher:typeof fetch = fetch) {
  const words = terms(query);
  if (!words.length) return [];
  const read = async (file:string):Promise<unknown> => {
    const response = await fetcher(new URL(file,root),{signal,credentials:"omit",redirect:"error"});
    return readJson(await boundedBody(response, 1_000_000));
  };
  const pages = new Map<number,Promise<unknown>>();
  const postings = await Promise.all(words.slice(0,8).map(async word => {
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
    if (words.length <= 8 || words.every(word => terms(row.title).includes(word))) result.push(row);
  }
  return result;
}
