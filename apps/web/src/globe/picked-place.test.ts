import { expect, test } from "vitest";

import { headingName, linkedRegion, PICKED_PLACE, pickedPlace, staysAt, withRegion } from "./picked-place";

const place = { name: "Key West, United States", longitude: -81.783, latitude: 24.555 };
const there = { longitude: -81.783, latitude: 24.555, radiusKm: 150 };

test("a zoom keeps the place, also around a pointer beside it", () => {
  expect(staysAt(place, there, { ...there, radiusKm: 12 })).toBe(true);
  expect(staysAt(place, there, { ...there, radiusKm: 2600 })).toBe(true);
  // Half the ring away from the centre, twice as close: the centre moves by a quarter of the old ring.
  expect(staysAt(place, there, { ...there, latitude: there.latitude + 37.5 / 111.2, radiusKm: 75 })).toBe(true);
});

test("a move leaves the place, and so does a zoom that puts it outside the ring", () => {
  expect(staysAt(place, there, { ...there, latitude: there.latitude + 5 / 111.2 })).toBe(false);
  // Panning north changes the ring a little on a flat map.
  expect(staysAt(place, there, { ...there, latitude: there.latitude + 30 / 111.2, radiusKm: 149.7 })).toBe(false);
  expect(staysAt(place, there, { ...there, latitude: there.latitude + 60 / 111.2, radiusKm: 40 })).toBe(false);
});

test("a state keeps its name while the ring stands mostly around it", () => {
  const florida = { name: "Florida, United States", longitude: -83.8, latitude: 27.8, region: { radiusKm: 440, code: "US-FL" } };
  const view = { longitude: -83.8, latitude: 27.8, radiusKm: 440 };
  const north = (km: number, radiusKm = 440) => staysAt(florida, view, { ...view, latitude: view.latitude + km / 111.2, radiusKm });
  // A small turn, and one step of the zoom buttons each way.
  expect([north(0), north(200), north(0, 220), north(0, 880)]).toEqual([true, true, true, true]);
  // Half the ring somewhere else, one city of it, or half the continent.
  expect([north(240), north(0, 150), north(0, 1200)]).toEqual([false, false, false]);
});

test("a link names a state by its code only", () => {
  const read = (query: string) => linkedRegion(new URL("https://example.test/?" + query));
  expect([read("region=US-FL"), read("region=GB-NORTH-YORKSHIRE")]).toEqual(["US-FL", "GB-NORTH-YORKSHIRE"]);
  for (const query of ["", "region=", "region=Free%20text", "region=us-fl", "region=US-%3Cb%3E", "region=US-" + "A".repeat(60)]) expect(read(query)).toBeNull();
  const url = new URL("https://example.test/?ll=1,2");
  withRegion(url, "US-FL");
  expect(url.search).toBe("?ll=1%2C2&region=US-FL");
  withRegion(url, undefined);
  expect(url.searchParams.has("region")).toBe(false);
});

test("the heading keeps a state only where its line has room", () => {
  expect(headingName("Key West, United States")).toBe("Key West, United States");
  expect(headingName("Springfield, Illinois, United States")).toBe("Springfield, Illinois, United States");
  expect(headingName("Jima, Southern Nations, Nationalities and Peoples, Ethiopia")).toBe("Jima, Ethiopia");
  expect(headingName("Singapore")).toBe("Singapore");
});

test("only a whole record in the history entry names the page", () => {
  expect(pickedPlace({ [PICKED_PLACE]: place })).toEqual(place);
  for (const state of [null, "x", {}, { [PICKED_PLACE]: null }, { [PICKED_PLACE]: { ...place, name: "" } },
    { [PICKED_PLACE]: { ...place, name: "x".repeat(161) } }, { [PICKED_PLACE]: { name: "Key West" } }]) expect(pickedPlace(state)).toBeNull();
});
