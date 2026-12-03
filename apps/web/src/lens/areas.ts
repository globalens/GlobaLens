import type { DecodedPointShard } from "@globalens/lens/point-shard";

export interface AreaCode { kind: 1 | 2 | 5; code: string; name?: string }
export interface AreaGroup extends AreaCode { count: number }
type Areas = DecodedPointShard["areas"];
export function areaCount(areas: Areas | undefined, area: AreaCode, language: number | null = null): number {
  let count = 0;
  if (areas) for (let i = 0; i < areas.kind.length; i++) {
    if ((language === null || areas.lang[i] === language) && areas.kind[i] === area.kind && areas.code[i] === area.code) count += areas.n[i] as number;
  }
  return count;
}

/** Counts stay scoped to the distinct country/ADM1 polygons intersecting the settled ring. */
export function areaGroups(entries: readonly {data:{areas?: Areas}}[], codes: readonly AreaCode[], language: number | null = null): AreaGroup[] {
  const counts = new Map<string, AreaGroup>();
  for (const c of codes) counts.set(`${c.kind}/${c.code}`, {...c, count:0});
  for (const {data:{areas}} of entries) {
    if (!areas) continue;
    for (let i = 0; i < areas.kind.length; i++) {
      if (language !== null && areas.lang[i] !== language) continue;
      const group = counts.get(`${areas.kind[i]}/${areas.code[i]}`);
      if (group) group.count += areas.n[i] as number;
    }
  }
  return [...counts.values()].filter(g => g.count > 0)
    .sort((a,b)=> b.count - a.count || a.code.localeCompare(b.code) || a.kind - b.kind);
}
