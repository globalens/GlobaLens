import { expect, test } from "vitest";
import { LANGS } from "@globalens/ui";
import { readView, withCamera, withLanguage } from "./view-state";

test("a shared view restores latitude, longitude, zoom and a language beyond the number keys", () => {
  const url = new URL("https://example.org/?story=sample&ll=50.45,30.52&z=5.2&lang=uk#map");
  expect(readView(url)).toEqual({center:[30.52,50.45], radiusKm:null, zoom:5.2, language:LANGS.findIndex(lang => lang.tag === "uk")});
  withCamera(url, {longitude:-180,latitude:0, zoom:6.5});
  withLanguage(url, null);
  expect(url.searchParams.get("ll")).toBe("0,-180");
  expect(url.searchParams.get("story")).toBe("sample");
  expect(url.searchParams.has("lang")).toBe(false);
  expect(url.hash).toBe("#map");
});

test("invalid URL fields fall back independently", () => {
  for (const input of ["ll=,12", "ll=12,181", "ll=91,0", "ll=0,5,2", "ll=Infinity,0"]) {
    expect(readView(new URL("https://example.org/?" + input)).center).toBeNull();
  }
  expect(readView(new URL("https://example.org/?z=16.5&lang=does-not-exist"))).toEqual({center:null,radiusKm:null,zoom:null,language:null});
});

test("a radius is validated independently of the legacy zoom and requires a centre", () => {
  const url = new URL("https://example.org/?ll=20,30&z=5");
  for (const value of ["0.999", "3000.001", "Infinity", "1e2", " 222 ", "-200"]) {
    url.searchParams.set("r", value);
    expect(readView(url)).toMatchObject({radiusKm:null, zoom:5});
  }
  for (const value of [1, 222.012, 3000]) {
    url.searchParams.set("r", String(value));
    expect(readView(url).radiusKm).toBe(value);
  }
  url.searchParams.delete("ll");
  expect(readView(url).radiusKm).toBeNull();
});

test("writing a camera replaces the radius and clears it when only the zoom is known", () => {
  const url = new URL("https://example.org/?ll=20,30&z=5&r=222&edition=example&story=7.9");
  withCamera(url, {latitude:21, longitude:30, zoom:6, radiusKm:155.0006});
  expect(readView(url)).toMatchObject({center:[30,21], radiusKm:155.001, zoom:6});
  withCamera(url, {latitude:21, longitude:30, zoom:6});
  expect(url.searchParams.has("r")).toBe(false);
  expect(url.searchParams.get("edition")).toBe("example");
  expect(url.searchParams.get("story")).toBe("7.9");
});
