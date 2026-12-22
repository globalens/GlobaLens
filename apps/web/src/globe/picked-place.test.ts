import { expect, test } from "vitest";

import { headingName, PICKED_PLACE, pickedPlace, staysAt } from "./picked-place";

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
