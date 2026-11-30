// GDELT codes that name the same place as the code its polygon carries (P1 task 18, Q16).
//
// A polygon of the geo file carries one code, its feature-state id (promoteId `code`). Where
// GDELT writes one place under two codes, the second is folded onto the first here: task 13 adds
// an alias's `areas` counts to its target's before it sets the polygon's feature-state, so the
// place is washed once, with both counts. build/keys.ts refuses an alias whose target has no
// polygon, and bench/geo_join.py folds the aliases when it measures.

export type GeoLayer = "countries" | "adm1";

export const CODE_ALIASES: Readonly<Record<GeoLayer, Readonly<Record<string, string>>>> = {
  countries: {
    // Serbia: GDELT writes both RI and RB (3,380 and 1,500 rows in the fixture week of
    // 9-15 November 2026); Natural Earth's polygon carries RI.
    RB: "RI",
  },
  adm1: {},
};

/** The code of the polygon that washes a GDELT code. */
export function polygonCode(layer: GeoLayer, code: string): string {
  return CODE_ALIASES[layer][code] ?? code;
}
