import { expect, test } from "vitest";
import { LANGS } from "@globalens/ui";
import { readView, withCamera, withLanguage } from "./view-state";

test("a shared view restores latitude, longitude, zoom and a language beyond the number keys", () => {
  const url = new URL("https://example.org/?story=sample&ll=50.45,30.52&z=5.2&lang=uk#map");
  expect(readView(url)).toEqual({center:[30.52,50.45], zoom:5.2, language:LANGS.findIndex(lang => lang.tag === "uk")});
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
  expect(readView(new URL("https://example.org/?z=16.5&lang=does-not-exist"))).toEqual({center:null,zoom:null,language:null});
});
