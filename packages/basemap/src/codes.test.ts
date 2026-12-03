import { describe, expect, test } from "vitest";

import { CODE_ALIASES, polygonCode, type GeoLayer } from "./codes.ts";

const SHAPE: Record<GeoLayer, RegExp> = { countries: /^[A-Z]{2}$/, adm1: /^[A-Z]{2}[A-Z0-9]{2}$/ };

describe("code aliases", () => {
  test("fold a second GDELT code for a place onto the code its polygon carries", () => {
    expect(polygonCode("countries", "RB")).toBe("RI");
    expect(polygonCode("countries", "RI")).toBe("RI");
    expect(polygonCode("countries", "UP")).toBe("UP");
    expect(polygonCode("adm1", "USCA")).toBe("USCA");
  });

  test.each(Object.keys(CODE_ALIASES) as GeoLayer[])("%s: every alias is a well-formed code that points at another, with no chains", (layer) => {
    const aliases = CODE_ALIASES[layer];
    for (const [alias, target] of Object.entries(aliases)) {
      expect(alias).toMatch(SHAPE[layer]);
      expect(target).toMatch(SHAPE[layer]);
      expect(target).not.toBe(alias);
      expect(aliases, `${alias} -> ${target} -> …`).not.toHaveProperty(target);
    }
  });
});
