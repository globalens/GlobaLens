import { describe, expect, test } from "vitest";

import { dataRange } from "./data-range.ts";

describe("byte offsets for local Arrow and PMTiles reads", () => {
  test.each([
    ["bytes=2-5", { start: 2, end: 5 }],
    ["bytes=7-", { start: 7, end: 9 }],
    ["bytes=-3", { start: 7, end: 9 }],
    ["bytes=-99999999999999999999", { start: 0, end: 9 }],
    ["bytes=4-99999999999999999999", { start: 4, end: 9 }],
    ["BYTES=0-0", { start: 0, end: 0 }],
    ["bytes=10-", "unsatisfiable"],
    ["bytes=-0", "unsatisfiable"],
  ] as const)("resolves %s in a ten-byte object", (header, expected) => {
    expect(dataRange(header, 10)).toEqual(expected);
  });

  test.each([undefined, "items=0-5", "bytes=-", "bytes=5-2", "bytes=0-1,4-6", "bytes=1.5-2"])(
    "ignores unsupported or malformed ranges (%s)", (header) => {
      expect(dataRange(header, 10)).toBeUndefined();
    },
  );

  test("a valid range on an empty object has no satisfiable bytes", () => {
    expect(dataRange("bytes=0-0", 0)).toBe("unsatisfiable");
    expect(dataRange("bytes=-1", 0)).toBe("unsatisfiable");
  });
});
