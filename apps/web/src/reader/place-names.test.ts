import {readFileSync} from "node:fs";
import {afterEach,expect,test,vi} from "vitest";
import {searchPlaces} from "../globe/places";
import {allPlaceNames,placeNames,placeRegions,placeTowns} from "./place-names";

afterEach(() => vi.unstubAllGlobals());

test("a place answers to the spelling typed, from the one file for its script", async () => {
  const read = vi.fn<typeof fetch>(async path =>
    new Response(readFileSync(new URL("../../public" + String(path), import.meta.url))));
  vi.stubGlobal("fetch",read);
  for (const [typed,name] of [["kiev","Kyiv, Ukraine"],["Deutschland","Germany"],["東京","Tokyo, Japan"],["القاهرة","Cairo, Egypt"],
    ["UK","United Kingdom"]] as const) {
    const [first] = searchPlaces(typed,await placeNames(typed));
    expect(first,typed).toMatchObject({name,exact:true});
  }
  expect(read.mock.calls.map(([path]) => path)).toEqual(["/place-names/latin.json","/place-names/han.json","/place-names/arabic.json"]);
});

test("the towns, the states and their spellings are asked for once each", async () => {
  const read = vi.fn<typeof fetch>(async path =>
    new Response(readFileSync(new URL("../../public" + String(path), import.meta.url))));
  vi.stubGlobal("fetch",read);
  for (let again = 0; again < 2; again++) {
    const towns = await placeTowns();
    expect(searchPlaces("Καβάλα",await allPlaceNames("Καβάλα"),towns)[0]).toMatchObject({name:"Kavala, Greece",exact:true});
    expect(searchPlaces("Βαυαρία",await allPlaceNames("Βαυαρία"),towns,await placeRegions())[0]).toMatchObject({name:"Bavaria, Germany",exact:true});
  }
  expect(read.mock.calls.map(([path]) => path).sort()).toEqual(["/place-names/greek.json","/place-names/regions-greek.json",
    "/place-names/regions.json","/place-names/towns-greek.json","/place-names/towns.json"]);
});

test("foreign country names that are everyday English words do not answer", async () => {
  vi.stubGlobal("fetch",vi.fn<typeof fetch>(async path =>
    new Response(readFileSync(new URL("../../public" + String(path), import.meta.url)))));
  for (const word of ["island","grenade","swiss","chili","suede"]) {
    expect(searchPlaces(word,await placeNames(word)).filter(place => place.exact),word).toEqual([]);
  }
});

test("a file that failed is asked for again", async () => {
  vi.resetModules();
  const {placeNames:fresh} = await import("./place-names");
  const read = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockImplementation(async path => new Response(readFileSync(new URL("../../public" + String(path), import.meta.url))));
  vi.stubGlobal("fetch",read);
  await expect(fresh("東京")).rejects.toThrow("offline");
  expect(searchPlaces("東京",await fresh("東京"))[0]).toMatchObject({name:"Tokyo, Japan",exact:true});
  expect(read).toHaveBeenCalledTimes(2);
});
