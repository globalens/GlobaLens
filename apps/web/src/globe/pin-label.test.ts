import { expect, test } from "vitest";
import { pinNames } from "./pin-label";

const LONDON = { longitude: -0.1167, latitude: 51.5 };
/** What the map itself writes: the city, and a village where the northern pin stands. */
const map = (longitude: number, latitude: number) => [
  { name: "London", ...LONDON, km: Math.abs(latitude - LONDON.latitude) * 111.2 },
  { name: "Pin Hill", longitude, latitude, km: 1 },
];

test("a pin in the city takes its name, and the map's own name gives way", () => {
  const near = map(LONDON.longitude, LONDON.latitude + 0.08);
  const names = pinNames(LONDON.longitude, LONDON.latitude + 0.08, near);
  expect(names.name).toBe("London");
  expect(names.beside).toBeNull();
  for (const zoom of [2, 6, 10]) expect(names.again(zoom).map(({ name }) => name)).toEqual(["London"]);
});

test("a pin beside the city leaves the city its name", () => {
  // About 18 km north.
  const near = map(LONDON.longitude, LONDON.latitude + 0.16);
  const names = pinNames(LONDON.longitude, LONDON.latitude + 0.16, near);
  expect(names.name).toBe("Pin Hill");
  expect(names.beside).toMatchObject({ city: "London" });
  // From afar the page writes the city beside the pin, and close up the map's own name has room.
  expect(names.again(4).map(({ name }) => name)).toEqual(["London", "Pin Hill"]);
  // At zoom 8 the pin still covers the names of the largest cities.
  expect(names.again(8).map(({ name }) => name)).toEqual(["London", "Pin Hill"]);
  expect(names.again(9).map(({ name }) => name)).toEqual(["Pin Hill"]);
  expect(pinNames(LONDON.longitude, LONDON.latitude + 0.16, []).name).toBe("");
});

test("a city that the map writes at the pin's own spot is written once", () => {
  // The list has the city's middle 12 km away, as it does for Istanbul, Phoenix and San Diego.
  const latitude = LONDON.latitude + 12 / 111.2;
  const names = pinNames(LONDON.longitude, latitude, [{ name: "London", longitude: LONDON.longitude, latitude, km: 0.5 }]);
  expect(names).toMatchObject({ name: "London", beside: null });
  for (const zoom of [2, 6, 10]) expect(names.again(zoom)).toHaveLength(1);
});

test("far from every city a pin has only the map's name for the spot", () => {
  expect(pinNames(-30, 0, [])).toMatchObject({ name: "", beside: null });
  expect(pinNames(-30, 0, []).again(4)).toEqual([]);
});
