import {readFileSync} from "node:fs";
import {afterEach,expect,test,vi} from "vitest";
import {searchPlaces} from "../globe/places";
import {placeNames} from "./place-names";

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
