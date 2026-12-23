/** Regions whose country our two sources, Natural Earth and GDELT, do not agree on. They are named
 * without one everywhere: in the search, in the heading and in a shared link (ADR-0044). The keys are the
 * names that the map's own data has. gen-regions.py finds the same regions for the search. */
const regions: ReadonlyMap<string, string> = new Map([
  ["Autonomous Republic of Crimea", "Crimea"],
  ["Sevastopol", "Sevastopol"],
  ["Laâyoune-Boujdour-Sakia El Hamra", "Laâyoune-Boujdour-Sakia El Hamra"],
  ["Oued Ed-Dahab", "Oued Ed-Dahab"],
]);

export const regionName = (name: string) => regions.get(name) ?? name;
export const isDisputed = (name: string) => regions.has(name);

/** "Bavaria, Germany", and "Crimea" alone. */
export function placeHeading(region: string | undefined, country: string | undefined): string {
  if (region && isDisputed(region)) return regionName(region);
  return [...new Set([region, country].filter(name => !!name?.trim()))].join(", ");
}
