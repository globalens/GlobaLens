import {useEffect,useState} from "react";
import {headlineLanguage,langByIndex,type OutletCopies} from "@globalens/ui";
import type {Listed,World,WorldHit} from "./world-search";

type Found = World | "failed";
// The day's index never changes, so a ring that moves on over an empty sea asks for nothing twice.
let last: {root:string; topic:string; listed:Listed | null; found:World} | null = null;

/** The whole world's headlines with these words, for a list that found none in its ring, or that
 * is at its end with those that are `listed`. Null while they load, or without a `root`. */
export function useWorld(root: string | null, topic: string, attempt: number, listed: Listed | null): Found | null {
  const [found,setFound] = useState<{root:string; topic:string; listed:Listed | null; attempt:number; result:Found} | null>(null);
  const known = last?.root === root && last?.topic === topic && last.listed === listed ? last.found : null;
  useEffect(() => {
    if (!root || known) return;
    const abort = new AbortController();
    Promise.all([import("./world-search"),import("./search-index")]).then(async ([{searchWorld},{searchIndex}]) => {
      const world = await searchWorld(searchIndex(root),topic,listed);
      if (abort.signal.aborted) return;
      last = {root,topic,listed,found:world};
      setFound({root,topic,listed,attempt,result:world});
    }).catch(() => {if (!abort.signal.aborted) setFound({root,topic,listed,attempt,result:"failed"});});
    return () => abort.abort();
  },[root,topic,listed,attempt,known]);
  if (!root) return null;
  return known ?? (found?.root === root && found.topic === topic && found.listed === listed && found.attempt === attempt ? found.result : null);
}

type Reported = Pick<WorldHit, "t" | "iv">;
/** When a report was published. Some outlets state a time that lies ahead of GDELT's collecting it. */
export const reportedAt = (row: Reported) => Math.min(row.t, row.iv * 15) * 60_000;
/** Whether that is GDELT's own time, because the outlet gave none before it. */
export const isCollected = (row: Reported) => row.t >= row.iv * 15;

/** The same report from other outlets, as the list shows it for the place itself. */
export function worldCopies(group: readonly WorldHit[]) {
  if (group.length < 2) return undefined;
  const byOutlet = new Map<string,OutletCopies>();
  for (const row of group) {
    const old = byOutlet.get(row.outlet), at = reportedAt(row);
    if (old && old.firstAt <= at) {byOutlet.set(row.outlet,{...old,count:old.count + 1}); continue;}
    byOutlet.set(row.outlet,{outlet:row.outlet,count:(old?.count ?? 0) + 1,firstAt:at,...(isCollected(row) && {collected:true}),
      ...(row.url && {original:{href:row.url,title:row.title,gloss:row.gloss,
        lang:headlineLanguage(row.title,langByIndex(row.lang)?.tag ?? "und")}})});
  }
  return {copies:group.length - 1,outlets:byOutlet.size,byOutlet:[...byOutlet.values()]};
}
