import {expect,test,vi} from "vitest";
import {countCollectionRange,editionEnd,formatCollectionRange,readEdition,writeEdition} from "./edition";

const site = vi.hoisted(() => ({savedDay:null as string | null}));
vi.mock("../data/hosts", () => ({get SAVED_DAY() { return site.savedDay; }}));
// A visitor nine hours ahead of UTC, set before any time is formatted.
vi.stubEnv("TZ","Asia/Tokyo");
const nov = (day:number, hour:number, minute=0) => Date.UTC(2026,10,day,hour,minute);

test("hour links round trip with the search, camera and language intact", () => {
  const url = new URL("https://example.test/?ll=1,2&lang=fr");
  const selection = {at:Date.UTC(2026,10,10,3), span:6 as const};
  writeEdition(url,selection);
  expect(readEdition(url)).toEqual(selection);
  expect(url.searchParams.get("lang")).toBe("fr");
  writeEdition(url,{at:null,span:24});
  expect(Object.fromEntries(url.searchParams)).toEqual({ll:"1,2",lang:"fr"});
});
test("rejects invalid hours, invalid calendar dates and unsupported windows", () => {
  for (const at of ["2026-02-30T03","yesterday","2026-11-10T99"]) {
    expect(readEdition(new URL("https://example.test/?span=92&at="+at))).toEqual({at:null,span:24});
  }
});
test("an hour ends on the last interval, capped by the edition watermark", () => {
  const latest = Date.UTC(2026,10,10,23,15);
  expect(editionEnd(latest,Date.UTC(2026,10,10,4))).toBe(Date.UTC(2026,10,10,4,45));
  expect(editionEnd(latest,Date.UTC(2026,10,10,23))).toBe(latest);
});
test("the count range uses only the shared entries, including all timestamps in an hour", () => {
  const newest = "2026-11-30T10:00:00Z", oldestShared = "2026-11-30T06:00:00Z";
  const entries = [
    {stamps:[newest]},
    {stamps:[oldestShared,"2026-11-30T06:45:00Z"]},
    {stamps:["2026-11-28T00:00:00Z"]},
  ];
  expect(countCollectionRange(entries,2)).toBe(formatCollectionRange(Date.parse(oldestShared),Date.parse(newest)));
  expect(countCollectionRange(entries,0)).toBe("");
});
test("a range names both days and whose clock it is, and one day only once", () => {
  const at = (day:number, hour:number, minute = 0) => Date.UTC(2026,10,day,hour,minute);
  expect(formatCollectionRange(at(9,23),at(10,15,45),"UTC")).toBe("9 Nov 23:00 to 10 Nov 15:45, your time");
  expect(formatCollectionRange(at(10,0),at(10,0),"UTC")).toBe("10 Nov 00:00, your time");
  expect(formatCollectionRange(at(10,0),at(10,23,45),"UTC")).toBe("10 Nov 00:00 to 23:45, your time");
  expect(formatCollectionRange(at(10,0),at(10,23,45),"Europe/Kyiv")).toBe("10 Nov 02:00 to 11 Nov 01:45, your time");
});

test("a saved day says 10 Nov on a Tokyo clock, and that the time is UTC", () => {
  site.savedDay = "2026-11-10";
  expect(formatCollectionRange(nov(10,0),nov(10,23,45))).toBe("10 Nov 00:00 to 23:45, UTC");
  site.savedDay = null;
});

test("a live day keeps the visitor's own clock", () => {
  expect(formatCollectionRange(nov(10,0),nov(10,23,45))).toBe("10 Nov 09:00 to 11 Nov 08:45, your time");
});
