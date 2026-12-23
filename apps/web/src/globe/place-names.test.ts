// The map writes a town's own name and the English one, unless a reader would take them for the same name.
// MapLibre's own evaluator reads the expression here, so the test and the map cannot disagree.
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { deepFieldStyle } from "@globalens/basemap";
import { expect, test } from "vitest";

const maplibre = realpathSync(fileURLToPath(new URL("../../node_modules/maplibre-gl/package.json", import.meta.url)));
const { createExpression } = createRequire(maplibre)("@maplibre/maplibre-gl-style-spec") as {
  createExpression(expression: unknown, key: string): { result: string; value: { evaluate(globals: { zoom: number }, feature: object): unknown } };
};
const ARCHIVE = "https://example.com/0123456789abcdef0123456789abcdef.pmtiles";
const field = deepFieldStyle({ basemapUrl: ARCHIVE, geoUrl: ARCHIVE }).layers.find(layer => layer.id === "deep-field/pm/places")?.layout["text-field"];

function label(name: string, english?: string) {
  const parsed = createExpression(field, "layers[0].layout.text-field");
  expect(parsed.result).toBe("success");
  return String(parsed.value.evaluate({ zoom: 6 }, { type: 1, properties: { name, ...(english && { "name:en": english }) } }));
}

test.each([["München", "Munich"], ["Köln", "Cologne"], ["Genève", "Geneva"], ["Wien", "Vienna"], ["Київ", "Kyiv"], ["東京", "Tokyo"], ["القاهرة", "Cairo"]])(
  "%s and %s are two names, and the map shows both", (name, english) => {
    expect(label(name, english)).toBe(`${name}\n${english}`);
  });

test.each([["Perú", "Peru"], ["Hannover", "Hanover"], ["London", "London"], ["Bogotá", "Bogota"]])("%s and %s are one name, written once", (name, english) => {
  expect(label(name, english)).toBe(english);
});

test("a town without an English name keeps its own", () => {
  expect(label("Kleinstadt")).toBe("Kleinstadt");
});
