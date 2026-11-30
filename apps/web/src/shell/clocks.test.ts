import { expect, test } from "vitest";
import { LANGS } from "@globalens/ui";
import type { NowDoc } from "../data/now";
import { globeClocks } from "./clocks";

const minute = 60_000;
const now = 1_000 * minute;
const doc: NowDoc = {bytes:100, seq:1, manifest:"test", writtenAt:now, streams:{
  english:{stamp:now-9*minute,listedAt:now-18*minute},
  translated:{stamp:now-24*minute,listedAt:now-31*minute},
}};
test("age uses the selected stream's newest stamp and its research lag is identified as typical", () => {
  expect(globeClocks(doc, now, null)).toMatchObject({minutes:9, stream:"all"});
  expect(globeClocks(doc, now, LANGS.findIndex(l=>l.tag==="ar"))).toMatchObject({minutes:24, stream:"translated"});
  expect(globeClocks(doc, now, 0)).toMatchObject({minutes:9, stream:"english"});
});
test("an empty or unreported stream has no age and future interval labels cannot yield negative ages", () => {
  expect(globeClocks({...doc,streams:{english:null,translated:null}}, now, null).minutes).toBeNull();
  expect(globeClocks({...doc,streams:{...doc.streams, translated:null}}, now, 1).minutes).toBeNull();
  expect(globeClocks(doc, now-30*minute, null).minutes).toBe(0);
});
