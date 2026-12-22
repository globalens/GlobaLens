import { describe, expect, test } from "vitest";

import { copiesLabel, interpolate, staleCopy, strings } from "./strings";

describe("the UI strings module", () => {
  test("the reader explains empty, retry, static and late states", () => {
    expect(strings.states.empty).toBe("No news from here in the last 24 hours.");
    expect(strings.states.failed).toBe("Couldn’t load the latest data.");
    expect(strings.states.retry).toBe("Retry");
    expect(strings.states.noWebgl).toBe("This browser can show the globe as a still image.");
    expect(staleCopy({ streams: ["english", "translated"], sinceUtc: "14:00" })).toBe(
      "GDELT hasn’t published since 14:00 UTC; showing the last good data",
    );
  });

  test("one stale stream is named", () => {
    expect(staleCopy({ streams: ["translated"], sinceUtc: "13:45" })).toBe(
      "GDELT hasn’t published translated articles since 13:45 UTC; showing the last good data",
    );
  });

  test("copies", () => {
    expect(copiesLabel(11, 4)).toBe("4 outlets");
    expect(copiesLabel(1, 1)).toBe("ran it 2 times");
    // Others ran it too, without a name, so one outlet did not run them all.
    expect(copiesLabel(2, 1, true)).toBe("1 named outlet");
  });

  test("interpolate splits a template around its placeholders", () => {
    expect(interpolate("Showing data from {time}.", { time: 7 })).toEqual(["Showing data from ", 7, "."]);
    expect(interpolate("{a} and {b}", { a: "x", b: "y" })).toEqual(["x", " and ", "y"]);
    expect(() => interpolate("{missing}", {})).toThrow(/missing/);
  });

  test("no string is empty", () => {
    const walk = (value: unknown): void => {
      if (typeof value === "string") expect(value.trim()).not.toBe("");
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    walk(strings);
  });
});
