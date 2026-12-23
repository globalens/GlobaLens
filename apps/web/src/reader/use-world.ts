import {useEffect,useState} from "react";
import {headlineLanguage,langByIndex,type OutletCopies} from "@globalens/ui";
import type {WorldHit} from "./world-search";

interface Groups { groups: readonly (readonly WorldHit[])[]; /** There are older ones too. */ more: boolean }
type Found = Groups | "failed";
// The day's index never changes, so a ring that moves on over an empty sea asks for nothing twice.
let last: {root:string; topic:string; found:Groups} | null = null;

/** The whole world's headlines with these words, for a list that found none in its ring. Null while
 * they load, or without a `root`. */
export function useWorld(root: string | null, topic: string, attempt: number): Found | null {
  const [found,setFound] = useState<{root:string; topic:string; attempt:number; result:Found} | null>(null);
  const known = last?.root === root && last?.topic === topic ? last.found : null;
  useEffect(() => {
    if (!root || known) return;
    const abort = new AbortController();
    Promise.all([import("./world-search"),import("./search-index")]).then(async ([{searchWorld,groupWorldHits},{searchIndex}]) => {
      const {hits,more} = await searchWorld(searchIndex(root),topic);
      const groups = {groups:groupWorldHits(hits),more};
      if (abort.signal.aborted) return;
      last = {root,topic,found:groups};
      setFound({root,topic,attempt,result:groups});
    }).catch(() => {if (!abort.signal.aborted) setFound({root,topic,attempt,result:"failed"});});
    return () => abort.abort();
  },[root,topic,attempt,known]);
  if (!root) return null;
  return known ?? (found?.root === root && found.topic === topic && found.attempt === attempt ? found.result : null);
}

/** When a report was published. Some outlets state a time that lies ahead of GDELT's collecting it. */
export const reportedAt = (row: WorldHit) => Math.min(row.t, row.iv * 15) * 60_000;

/** The same report from other outlets, as the list shows it for the place itself. */
export function worldCopies(group: readonly WorldHit[]) {
  if (group.length < 2) return undefined;
  const byOutlet = new Map<string,OutletCopies>();
  for (const row of group) {
    const old = byOutlet.get(row.outlet), at = reportedAt(row);
    if (old && old.firstAt <= at) {byOutlet.set(row.outlet,{...old,count:old.count + 1}); continue;}
    byOutlet.set(row.outlet,{outlet:row.outlet,count:(old?.count ?? 0) + 1,firstAt:at,
      ...(row.url && {original:{href:row.url,title:row.title,gloss:row.gloss,
        lang:headlineLanguage(row.title,langByIndex(row.lang)?.tag ?? "und")}})});
  }
  return {copies:group.length - 1,outlets:byOutlet.size,byOutlet:[...byOutlet.values()]};
}
