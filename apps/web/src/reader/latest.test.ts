import {expect,test} from "vitest";
import {inSavedDay} from "./latest";

const edition = "a".repeat(32), view = "ll=37.57,-122.3&z=8&r=13&q=library&lang=es&story=1.2&drawer=half";
const opened = (search:string) => decodeURIComponent(inSavedDay(new URL("https://example.test/?" + search),"2026-11-10").search.slice(1));

test("a link whose pack is gone keeps its place, ring, subject and hour in the day that is here", () => {
  expect(opened(`${view}&at=2026-11-10T06&span=6&edition=${edition}`)).toBe(view + "&at=2026-11-10T06&span=6");
  expect(opened(`${view}&pass=2026-11-10.${edition}`)).toBe(view);
});

test("an hour of another day is not in this one, so the link opens the whole day", () => {
  expect(opened(`${view}&at=2026-11-09T06&span=1&edition=${edition}`)).toBe(view);
});
