import { describe, expect, test } from "vitest";

import { codeIndex, keyAdmin, type KeyedFeature } from "./keys.ts";

const square = (x: number, y: number) => ({
  type: "Polygon",
  coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]],
});

/** A Natural Earth admin-0 feature with the fields keys.ts reads, and one it must drop. */
const country = (adm0: string, fips: string, name: string, extra: Record<string, unknown> = {}) => ({
  type: "Feature",
  properties: { ADM0_A3: adm0, FIPS_10: fips, NAME: name, NAME_EN: name, POP_EST: 1000, ...extra },
  geometry: square(0, 0),
});

/** A Natural Earth admin-1 feature. */
const region = (fields: Record<string, unknown>) => ({
  type: "Feature",
  properties: { adm0_a3: "XXX", iso_a2: "XX", name: "A region", fips: null, gns_adm1: null, postal: null, region: null, iso_3166_2: null, wikidataid: "Q1", ...fields },
  geometry: square(1, 1),
});

const collection = (features: unknown[]) => ({ type: "FeatureCollection", features });

function codes(features: KeyedFeature[]): string[] {
  return features.map((feature) => feature.properties.code);
}

describe("countries: FIPS 10-4 codes, as GDELT writes them", () => {
  test("Natural Earth's FIPS_10, with the English name", () => {
    const { countries } = keyAdmin(collection([country("UKR", "UP", "Ukraine"), country("DEU", "GM", "Germany")]), collection([]));
    expect(countries.features).toEqual([
      { type: "Feature", properties: { code: "GM", name: "Germany" }, geometry: square(0, 0) },
      { type: "Feature", properties: { code: "UP", name: "Ukraine" }, geometry: square(0, 0) },
    ]);
  });

  test("the countries Natural Earth leaves without a code, or gives another code than GDELT's", () => {
    const { countries } = keyAdmin(
      collection([country("ISR", "-99", "Israel"), country("NOR", "-99", "Norway"), country("SDS", "-99", "South Sudan"), country("SRB", "RI", "Serbia")]),
      collection([]),
    );
    expect(codes(countries.features)).toEqual(["IS", "NO", "OD", "RI"]);
  });

  test("a country with no code GDELT uses is dropped, and the report says why", () => {
    const { countries, report } = keyAdmin(collection([country("SOL", "-99", "Somaliland"), country("ARG", "AR", "Argentina")]), collection([]));
    expect(codes(countries.features)).toEqual(["AR"]);
    expect(report.countries.dropped).toEqual([{ name: "Somaliland", reason: "no FIPS 10-4 code: -99" }]);
  });

  test("places GDELT names as countries that Natural Earth keeps as regions: the French overseas regions, Gaza and the West Bank", () => {
    const { countries } = keyAdmin(
      collection([country("PSX", "-99", "Palestine"), country("FRA", "FR", "France")]),
      collection([
        region({ adm0_a3: "NOR", iso_3166_2: "NO-21", name: "Svalbard" }),
        region({ adm0_a3: "FRA", iso_3166_2: "FR-RE", name: "La Réunion" }),
        region({ adm0_a3: "FRA", iso_3166_2: "FR-GP", name: "Guadeloupe" }),
        region({ adm0_a3: "PSX", iso_3166_2: "PS-GZZ", name: "Gaza Strip" }),
        region({ adm0_a3: "PSX", iso_3166_2: "PS-WBK", name: "West Bank" }),
      ]),
    );
    // Palestine's own polygon is not keyed: GDELT's two codes each have their own.
    expect(countries.features.map((feature) => [feature.properties.code, feature.properties.name])).toEqual([
      ["FR", "France"],
      ["GP", "Guadeloupe"],
      ["GZ", "Gaza Strip"],
      ["RE", "La Réunion"],
      ["SV", "Svalbard"],
      ["WE", "West Bank"],
    ]);
  });
});

describe("ADM1: GDELT's country code and ADM1 code", () => {
  test("a US state is US plus its postal code (USCA), not its FIPS code (US06)", () => {
    const { adm1 } = keyAdmin(collection([]), collection([region({ adm0_a3: "USA", iso_a2: "US", name: "California", fips: "US06", postal: "CA" })]));
    expect(adm1.features).toEqual([{ type: "Feature", properties: { code: "USCA", name: "California" }, geometry: square(1, 1) }]);
  });

  test("elsewhere the GNS code comes first and the FIPS code second (measured on the fixture week)", () => {
    const { adm1 } = keyAdmin(
      collection([]),
      collection([
        region({ name: "Both", fips: "XX01", gns_adm1: "XX02" }),
        region({ name: "FIPS only", fips: "XX03" }),
        region({ name: "GNS only", gns_adm1: "XX04" }),
      ]),
    );
    expect(adm1.features.map((feature) => [feature.properties.code, feature.properties.name])).toEqual([
      ["XX02", "Both"],
      ["XX03", "FIPS only"],
      ["XX04", "GNS only"],
    ]);
  });

  test("a Spanish province takes its autonomous community's code, which is what GDELT writes", () => {
    const { adm1 } = keyAdmin(
      collection([]),
      collection([
        region({ adm0_a3: "ESP", iso_a2: "ES", name: "Cantabria", region: "Cantabria", fips: "SP85" }),
        region({ adm0_a3: "ESP", iso_a2: "ES", name: "Bizkaia", region: "País Vasco", fips: "SP94" }),
        region({ adm0_a3: "ESP", iso_a2: "ES", name: "Gipuzkoa", region: "País Vasco", fips: "SP94" }),
      ]),
    );
    expect(codes(adm1.features)).toEqual(["SP39", "SP59", "SP59"]);
  });

  test("Puerto Rico is a US state in GDELT (USPR) and a country in Natural Earth", () => {
    const { countries, adm1 } = keyAdmin(collection([country("PRI", "RQ", "Puerto Rico")]), collection([]));
    expect(codes(countries.features)).toEqual(["RQ"]);
    expect(adm1.features).toEqual([{ type: "Feature", properties: { code: "USPR", name: "Puerto Rico" }, geometry: square(0, 0) }]);
  });

  test("a region with no usable code is dropped, and the report says why", () => {
    const { adm1, report } = keyAdmin(collection([]), collection([region({ name: "Martinique", fips: "MB**" }), region({ name: "Saipan", fips: "110" })]));
    expect(adm1.features).toEqual([]);
    expect(report.adm1.dropped).toEqual([
      { name: "Martinique", reason: "no ADM1 code: fips MB**, gns_adm1 null" },
      { name: "Saipan", reason: "no ADM1 code: fips 110, gns_adm1 null" },
    ]);
  });
});

describe("the output", () => {
  test("keeps only the code and the name, so the tiles carry nothing else", () => {
    const { countries, adm1 } = keyAdmin(
      collection([country("UKR", "UP", "Ukraine", { NAME_EN: "Ukraine", NAME_UK: "Україна" })]),
      collection([region({ name: "Kyiv", gns_adm1: "UP12" })]),
    );
    for (const feature of [...countries.features, ...adm1.features]) expect(Object.keys(feature.properties).sort()).toEqual(["code", "name"]);
  });

  test("falls back to Natural Earth's own name when there is no English one", () => {
    const { adm1 } = keyAdmin(collection([]), collection([region({ name: "Entre Ríos", name_en: null, gns_adm1: "AR08" })]));
    expect(adm1.features[0]?.properties.name).toBe("Entre Ríos");
  });

  test("is the same whatever order Natural Earth lists its features in", () => {
    const features = [country("UKR", "UP", "Ukraine"), country("DEU", "GM", "Germany"), country("CHN", "CH", "China")];
    const regions = [region({ name: "B", gns_adm1: "UP02" }), region({ name: "A", gns_adm1: "UP01" }), region({ name: "A2", gns_adm1: "UP01" })];
    const one = keyAdmin(collection(features), collection(regions));
    const other = keyAdmin(collection([...features].reverse()), collection([...regions].reverse()));
    expect(JSON.stringify(other)).toBe(JSON.stringify(one));
  });

  test("reports the codes that several polygons share, and lists every code for bench/geo_join.py", () => {
    const { report, codes: list } = keyAdmin(
      collection([country("CUW", "NT", "Curaçao"), country("SXM", "NT", "Sint Maarten"), country("ARG", "AR", "Argentina")]),
      collection([region({ name: "A", gns_adm1: "UP01" })]),
    );
    expect(report.countries.shared).toEqual({ NT: 2 });
    expect(list).toEqual({ countries: ["AR", "NT"], adm1: ["UP01"] });
  });

  test("an alias in the emitted code index resolves to exactly one existing polygon code", () => {
    const codes = { countries: ["RI"], adm1: [] };
    expect(codeIndex(codes)).toEqual({ ...codes, aliases: { countries: { RB: "RI" }, adm1: {} } });
    expect(() => codeIndex({ countries: ["RB"], adm1: [] })).toThrow(/RI/);
    expect(() => codeIndex({ countries: ["RI", "RB"], adm1: [] })).toThrow(/RB/);
  });

  test("refuses input that is not a GeoJSON feature collection", () => {
    expect(() => keyAdmin({ type: "Feature" }, collection([]))).toThrow(/FeatureCollection/);
  });
});
