import {expect,test} from "vitest";
import {countCollectionRange,editionEnd,readEdition,writeEdition} from "./edition";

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
  const format = new Intl.DateTimeFormat(undefined,{
    month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short",
  });
  expect(countCollectionRange(entries,2)).toBe(format.formatRange(Date.parse(oldestShared),Date.parse(newest)));
  expect(countCollectionRange(entries,0)).toBe("");
});
