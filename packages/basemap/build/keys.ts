// Natural Earth's countries and ADM1, keyed by GDELT's codes (P1 task 18; design note Q16).
//
//   node build/keys.ts --countries ne_10m_admin_0_countries.geojson \
//                      --adm1 ne_10m_admin_1_states_provinces.geojson --out DIR
//
// Writes DIR/countries.geojson and DIR/adm1.geojson, whose features keep only `code` and an
// English `name`; DIR/codes.json, the codes each layer has (bench/geo_join.py reads it); and
// DIR/keys-report.json, what was dropped and which codes several polygons share.
//
// GDELT writes a country as its FIPS 10-4 code (UP, GM), a US state as US plus the state's postal
// code (USCA), and another ADM1 as the country's code plus the region's FIPS code (UP12). The
// washes join the point shards' `areas` rows to these polygons by that code (task 13). The rules
// and the tables below were measured on the fixture week of 9-15 November 2026 with
// bench/geo_join.py; every exception names the GDELT code and the place GDELT's own location
// names give for it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { CODE_ALIASES } from "../src/codes.ts";

/** Countries Natural Earth leaves without a FIPS 10-4 code, or gives another code than GDELT's. By ADM0_A3. */
export const COUNTRY_CODES: Readonly<Record<string, string>> = {
  ISR: "IS", // Israel: FIPS_10 is -99 in Natural Earth 5.1.2
  NOR: "NO", // Norway: -99
  SDS: "OD", // South Sudan: -99
};

/** Countries whose own polygon is not keyed, because GDELT splits it between codes drawn below. */
export const COUNTRIES_NOT_KEYED: ReadonlySet<string> = new Set(["PSX"]);

/**
 * Places GDELT writes as countries and Natural Earth keeps as ADM1 regions, by the region's
 * ISO 3166-2 code: France's overseas regions, which Natural Earth folds into France, and the
 * West Bank and Gaza, which it joins as Palestine.
 */
export const COUNTRIES_FROM_ADM1: Readonly<Record<string, string>> = {
  "FR-GF": "FG", // French Guiana
  "FR-GP": "GP", // Guadeloupe
  "FR-MQ": "MB", // Martinique
  "FR-RE": "RE", // Réunion
  "FR-YT": "MF", // Mayotte
  "NO-21": "SV", // Svalbard
  "PS-GZZ": "GZ", // Gaza Strip
  "PS-WBK": "WE", // West Bank
};

/** Places GDELT writes as US states and Natural Earth keeps as countries. By ADM0_A3. */
export const ADM1_FROM_COUNTRIES: Readonly<Record<string, string>> = {
  PRI: "USPR", // Puerto Rico
};

/**
 * Spain: Natural Earth's ADM1 polygons are provinces, coded with FIPS codes newer than GDELT's.
 * GDELT writes the autonomous communities with the FIPS 10-4 codes, so each province takes its
 * community's code, by Natural Earth's `region`, and a wash covers the whole community.
 */
export const SPAIN: Readonly<Record<string, string>> = {
  "Islas Baleares": "SP07",
  "La Rioja": "SP27",
  Madrid: "SP29",
  Murcia: "SP31",
  "Foral de Navarra": "SP32",
  Asturias: "SP34",
  Cantabria: "SP39",
  Andalucía: "SP51",
  Aragón: "SP52",
  "Canary Is.": "SP53",
  "Castilla-La Mancha": "SP54",
  "Castilla y León": "SP55",
  Cataluña: "SP56",
  Extremadura: "SP57",
  Galicia: "SP58",
  "País Vasco": "SP59",
  Valenciana: "SP60",
};

const COUNTRY_CODE = /^[A-Z]{2}$/;
const ADM1_CODE = /^[A-Z]{2}[A-Z0-9]{2}$/;

interface Geometry {
  type: "Polygon" | "MultiPolygon";
  coordinates: unknown;
}

export interface KeyedFeature {
  type: "Feature";
  properties: { code: string; name: string };
  geometry: Geometry;
}

export interface KeyedCollection {
  type: "FeatureCollection";
  features: KeyedFeature[];
}

export interface LayerReport {
  features: number;
  codes: number;
  /** Codes that several polygons carry, and how many: a wash covers all of them. */
  shared: Record<string, number>;
  dropped: { name: string; reason: string }[];
}

export interface Keyed {
  countries: KeyedCollection;
  adm1: KeyedCollection;
  codes: { countries: string[]; adm1: string[] };
  report: { countries: LayerReport; adm1: LayerReport };
}

type Properties = Record<string, unknown>;
interface Input {
  properties: Properties;
  geometry: unknown;
}

function features(collection: unknown, what: string): Input[] {
  const { type, features: list } = (collection ?? {}) as { type?: unknown; features?: unknown };
  if (type !== "FeatureCollection" || !Array.isArray(list)) throw new Error(`${what} is not a GeoJSON FeatureCollection`);
  return (list as unknown[]).map((item) => {
    const { properties, geometry } = (item ?? {}) as { properties?: unknown; geometry?: unknown };
    return { properties: (properties ?? {}) as Properties, geometry };
  });
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function polygon(geometry: unknown): Geometry | undefined {
  const type = (geometry as { type?: unknown } | null)?.type;
  return type === "Polygon" || type === "MultiPolygon" ? (geometry as Geometry) : undefined;
}

class Layer {
  readonly features: KeyedFeature[] = [];
  readonly dropped: { name: string; reason: string }[] = [];

  add(code: string, name: string, geometry: unknown): void {
    const shape = polygon(geometry);
    if (shape === undefined) {
      this.dropped.push({ name, reason: "no polygon" });
      return;
    }
    this.features.push({ type: "Feature", properties: { code, name }, geometry: shape });
  }

  drop(name: string, reason: string): void {
    this.dropped.push({ name, reason });
  }

  finish(): { collection: KeyedCollection; codes: string[]; report: LayerReport } {
    // Sorted by code, then name, then shape, so the output does not depend on the input's order.
    const sorted = [...this.features].sort(
      (a, b) =>
        a.properties.code.localeCompare(b.properties.code, "en") ||
        a.properties.name.localeCompare(b.properties.name, "en") ||
        JSON.stringify(a.geometry).localeCompare(JSON.stringify(b.geometry), "en"),
    );
    const counts = new Map<string, number>();
    for (const feature of sorted) counts.set(feature.properties.code, (counts.get(feature.properties.code) ?? 0) + 1);
    const shared = Object.fromEntries([...counts].filter(([, count]) => count > 1));
    const dropped = [...this.dropped].sort((a, b) => a.name.localeCompare(b.name, "en") || a.reason.localeCompare(b.reason, "en"));
    return {
      collection: { type: "FeatureCollection", features: sorted },
      codes: [...counts.keys()],
      report: { features: sorted.length, codes: counts.size, shared, dropped },
    };
  }
}

export function keyAdmin(neCountries: unknown, neAdm1: unknown): Keyed {
  const countries = new Layer();
  const adm1 = new Layer();

  for (const { properties: p, geometry } of features(neCountries, "the countries file")) {
    const a3 = String(p.ADM0_A3);
    const name = text(p.NAME_EN) ?? text(p.NAME) ?? a3;
    const fromAdm1 = ADM1_FROM_COUNTRIES[a3];
    if (fromAdm1 !== undefined) adm1.add(fromAdm1, name, geometry);
    if (COUNTRIES_NOT_KEYED.has(a3)) continue;
    const code = COUNTRY_CODES[a3] ?? String(p.FIPS_10);
    if (COUNTRY_CODE.test(code)) countries.add(code, name, geometry);
    else countries.drop(name, `no FIPS 10-4 code: ${code}`);
  }

  for (const { properties: p, geometry } of features(neAdm1, "the ADM1 file")) {
    const name = text(p.name_en) ?? text(p.name) ?? String(p.adm1_code);
    const asCountry = COUNTRIES_FROM_ADM1[String(p.iso_3166_2)];
    if (asCountry !== undefined) countries.add(asCountry, name, geometry);

    const postal = String(p.postal);
    const spain = p.adm0_a3 === "ESP" ? SPAIN[String(p.region)] : undefined;
    const gns = String(p.gns_adm1);
    const fips = String(p.fips);
    const code =
      spain ??
      (p.iso_a2 === "US" && COUNTRY_CODE.test(postal) ? `US${postal}` : undefined) ??
      (ADM1_CODE.test(gns) ? gns : undefined) ??
      (ADM1_CODE.test(fips) ? fips : undefined);
    if (code !== undefined) adm1.add(code, name, geometry);
    else adm1.drop(name, `no ADM1 code: fips ${fips}, gns_adm1 ${gns}`);
  }

  const c = countries.finish();
  const a = adm1.finish();
  return {
    countries: c.collection,
    adm1: a.collection,
    codes: { countries: c.codes, adm1: a.codes },
    report: { countries: c.report, adm1: a.report },
  };
}

/** Fail the full build if new upstream geometry leaves a runtime alias ambiguous or orphaned. */
export function codeIndex(codes: Keyed["codes"]): Keyed["codes"] & { aliases: typeof CODE_ALIASES } {
  for (const layer of ["countries", "adm1"] as const) {
    const ids = new Set(codes[layer]);
    for (const [alias, target] of Object.entries(CODE_ALIASES[layer])) {
      if (!ids.has(target)) throw new Error(`${layer}: ${alias} points to missing polygon ${target}`);
      if (ids.has(alias)) throw new Error(`${layer}: alias ${alias} already has a polygon`);
    }
  }
  return { ...codes, aliases: CODE_ALIASES };
}

function main(): void {
  const { values } = parseArgs({ options: { countries: { type: "string" }, adm1: { type: "string" }, out: { type: "string" } } });
  if (values.countries === undefined || values.adm1 === undefined || values.out === undefined) {
    throw new Error("--countries, --adm1 and --out are required");
  }
  const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
  const keyed = keyAdmin(read(values.countries), read(values.adm1));
  const index = codeIndex(keyed.codes);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "countries.geojson"), JSON.stringify(keyed.countries));
  writeFileSync(join(values.out, "adm1.geojson"), JSON.stringify(keyed.adm1));
  writeFileSync(join(values.out, "codes.json"), `${JSON.stringify(index)}\n`);
  writeFileSync(join(values.out, "keys-report.json"), `${JSON.stringify(keyed.report, null, 2)}\n`);
  const { countries, adm1 } = keyed.report;
  process.stdout.write(
    `countries: ${countries.features} polygons, ${countries.codes} codes, ${countries.dropped.length} dropped\n` +
      `adm1: ${adm1.features} polygons, ${adm1.codes} codes, ${adm1.dropped.length} dropped\n`,
  );
}

if (import.meta.main) main();
