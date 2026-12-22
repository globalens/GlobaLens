import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import { searchPlaces, zoneAnchor, nearbyCity } from "./places";
import { formatCoordinates, nearestNewsPoint } from "./news-point";
import index from "./place-index.json";

test("place search accepts accents, city and country names, and excludes blank queries", () => {
  expect(searchPlaces(" ")).toEqual([]);
  expect(searchPlaces("sao paulo")[0]?.name).toContain("São Paulo");
  expect(searchPlaces("Japan")[0]?.name).toBe("Japan");
  expect(searchPlaces("Tokyo")[0]?.longitude).toBeCloseTo(139.75, 0);
});

test("time zones locate both hemispheres and half-hour zones without device location", () => {
  for (const [zone, lat, lon] of [
    ["America/Los_Angeles",34,-118], ["Australia/Sydney",-34,151], ["Asia/Kolkata",23,88],
    ["Europe/Kyiv",50,30], ["Pacific/Auckland",-37,175], ["Asia/Tokyo",36,140],
  ] as const) {
    const anchor = zoneAnchor(zone, 0);
    expect(Math.abs(anchor.latitude - lat)).toBeLessThan(2);
    expect(Math.abs(anchor.longitude - lon)).toBeLessThan(2);
  }
});

test("the closest published point crosses the date line, respects language and handles an empty day", () => {
  const rad = (deg: number) => deg * Math.PI / 180;
  const vectors = Float32Array.from([130, -179].flatMap(lon => [Math.cos(rad(lon)),Math.sin(rad(lon)),0]));
  const batches = [{ vectors, languages: Uint8Array.of(1, 2) }];
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, null)?.longitude).toBeCloseTo(-179);
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, 1)?.longitude).toBeCloseTo(130);
  const ring = createLensCap(179, 0, rad(5));
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, null, ring)?.longitude).toBeCloseTo(130);
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, 2, ring)).toBeNull();
  expect(nearestNewsPoint([], {latitude:0,longitude:0}, null)).toBeNull();
});

test("coastal news points have a local name even where a small-scale land polygon misses the city", () => {
  expect(nearbyCity(-73.98,40.76)?.name).toContain("New York");
  expect(nearbyCity(174.73,-36.85)?.name).toContain("Auckland");
  expect(nearbyCity(-144,0)).toBeNull();
});

test("coordinates identify both hemispheres for points outside the city catalogue", () => {
  expect(formatCoordinates(20, 30)).toBe("20.00° N 30.00° E");
  expect(formatCoordinates(-45.123, -144.567)).toBe("45.12° S 144.57° W");
});

const read = (script: string) => JSON.parse(readFileSync(new URL("../../public/place-names/" + script + ".json", import.meta.url), "utf8")) as string[];
const scripts = ["arabic", "bengali", "cyrillic", "devanagari", "greek", "han", "hangul", "hebrew", "latin"];

test("words that are not a place name never answer as one", () => {
  const names = {cities:read("latin"), countries:new Map<string,string[]>()};
  for (const word of ["war", "oil", "ai", "rain", "election", "sam", "pristine", "canton"]) {
    expect(searchPlaces(word, names).filter(place => place.exact), word).toEqual([]);
  }
  expect(searchPlaces("oil", names)).toEqual([]);
  expect(searchPlaces("ai", names).map(place => place.name).join()).not.toContain("Taiwan");
  expect(searchPlaces("war", names).map(place => place.name)).toEqual(["Warsaw, Poland", "Warri, Nigeria", "Varanasi, India"]);
});

test("a small place whose name is an everyday word is listed, but Enter does not go there", () => {
  for (const [word, name] of [["orange","Orange, Australia"], ["mary","Mary, Turkmenistan"], ["male","Malé, Maldives"], ["troll","Troll, Antarctica"]] as const) {
    const [first] = searchPlaces(word);
    expect(first, word).toMatchObject({name, exact:false});
  }
  // Its own accent, its country, or a place people do mean by the word still goes there.
  expect(searchPlaces("Malé")[0]).toMatchObject({name:"Malé, Maldives", exact:true});
  expect(searchPlaces("Orange, Australia")[0]).toMatchObject({name:"Orange, Australia", exact:true});
  for (const word of ["turkey", "phoenix", "chad"]) expect(searchPlaces(word)[0]?.exact, word).toBe(true);
});

test("vowel signs count in Hindi and Bengali names", () => {
  // Each wrong word differs from the city beside it only in its vowel signs.
  for (const [script, right, wrong] of [["devanagari","दिल्ली","दुल्ला"], ["bengali","মুম্বই","মম্বই"]] as const) {
    const names = {cities:read(script), countries:new Map<string,string[]>()};
    expect(searchPlaces(right, names)[0]?.exact, right).toBe(true);
    expect(searchPlaces(wrong, names), wrong).toEqual([]);
  }
});

test("a city answers to its old, foreign and native spellings", () => {
  for (const [script, typed, name] of [
    ["latin","kiev","Kyiv, Ukraine"], ["latin","Moskau","Moscow, Russia"], ["cyrillic","Київ","Kyiv, Ukraine"],
    ["han","東京","Tokyo, Japan"], ["han","名古屋","Nagoya, Japan"], ["arabic","القاهرة","Cairo, Egypt"],
    ["devanagari","दिल्ली","Delhi, India"], ["hangul","서울","Seoul, South Korea"], ["greek","Αθήνα","Athens, Greece"],
  ] as const) {
    const [first] = searchPlaces(typed, {cities:read(script), countries:new Map()});
    expect([typed, first?.name, first?.exact]).toEqual([typed, name, true]);
  }
});

test("a country can follow the city, and its own names lead to it", () => {
  const names = {cities:[], countries:new Map([["Germany",["Deutschland"]], ["United Kingdom",["UK"]]])};
  expect(searchPlaces("deutschland", names)[0]).toMatchObject({name:"Germany", exact:true});
  expect(searchPlaces("London UK", names)[0]).toMatchObject({name:"London, United Kingdom", exact:true});
  expect(searchPlaces("Paris, France")[0]).toMatchObject({name:"Paris, France", exact:true});
  expect(searchPlaces("york")[0]?.name).toContain("New York");
});

test("each script's file has one row per city and stays small", () => {
  for (const script of scripts) {
    expect(read(script), script).toHaveLength(index.name.length);
    expect(gzipSync(JSON.stringify(read(script))).length, script).toBeLessThan(24_000);
  }
});
