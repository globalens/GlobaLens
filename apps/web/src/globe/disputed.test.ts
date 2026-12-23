import { expect, test } from "vitest";

import { placeHeading } from "./disputed";

test("a region has its country beside it, and disputed ones have none", () => {
  expect(placeHeading("Bavaria", "Germany")).toBe("Bavaria, Germany");
  expect(placeHeading("Luxembourg", "Luxembourg")).toBe("Luxembourg");
  expect(placeHeading(undefined, "Germany")).toBe("Germany");
  expect(placeHeading(undefined, undefined)).toBe("");
  expect(placeHeading("Autonomous Republic of Crimea", "Russia")).toBe("Crimea");
  expect(placeHeading("Sevastopol", "Ukraine")).toBe("Sevastopol");
});
