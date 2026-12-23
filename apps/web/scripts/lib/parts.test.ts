// CI runs the browser suite in parts, one machine each (.github/workflows/ci.yml). These hold the
// one thing that must never fail quietly: every test is in exactly one part.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { partsOf, timesFromLog } from "./parts.ts";

const unit = (key: string, tests = 1) => ({ key, tests });

describe("partsOf", () => {
  const units = [unit("a"), unit("b"), unit("c"), unit("d"), unit("e")];
  const times = { a: 50, b: 40, c: 30, d: 20, e: 10 };

  it("gives every unit exactly one part between 1 and the number of parts", () => {
    const parts = partsOf(units, times, 3);
    expect([...parts.keys()].sort()).toEqual(["a", "b", "c", "d", "e"]);
    for (const part of parts.values()) expect([1, 2, 3]).toContain(part);
  });

  it("puts the longest units first, each into the part with the least time so far", () => {
    expect(Object.fromEntries(partsOf(units, times, 2))).toEqual({ a: 1, b: 2, c: 2, d: 1, e: 1 });
  });

  it("answers the same whatever order the units arrive in, so that every machine agrees", () => {
    const even = { a: 5, b: 5, c: 5, d: 5, e: 5 };
    expect(partsOf([...units].reverse(), even, 3)).toEqual(partsOf(units, even, 3));
  });

  it("estimates a unit with no recorded time from its number of tests", () => {
    const parts = partsOf([unit("old"), unit("new", 100), unit("other")], { old: 60, other: 60 }, 2);
    expect(parts.get("old")).toBe(parts.get("other"));
    expect(parts.get("new")).not.toBe(parts.get("old"));
  });

  it("ignores a recorded time for a file that is gone", () => {
    expect([...partsOf([unit("a")], { a: 1, gone: 900 }, 4)]).toEqual([["a", 1]]);
  });
});

describe("timesFromLog", () => {
  it("adds up the list reporter's times per project and file, from a GitHub job log", () => {
    const prefix = "browser\tRun\t2026-12-22T13:01:34Z ";
    const log = [
      `${prefix}  ✓    1 [desktop] › e2e/a.spec.ts:16:3 › one (2.4s)`,
      `${prefix}  ✘    2 [desktop] › e2e/a.spec.ts:20:3 › two › (nested) (800ms)`,
      `${prefix}  ✓    3 [phone] › e2e/a.spec.ts:16:3 › one (1.5m)`,
      `${prefix}  -    4 [phone] › e2e/b.spec.ts:3:1 › skipped`,
      `${prefix}  ✓    5 [desktop] › hosting/navigation.spec.ts:3:1 › another suite (2.3s)`,
    ].join("\n");
    // A file that only skips in a project takes no time there, and must not be estimated.
    expect(timesFromLog(log)).toEqual({ "desktop a.spec.ts": 3.2, "phone a.spec.ts": 90, "phone b.spec.ts": 0 });
  });
});

describe("the parts CI runs", () => {
  const web = fileURLToPath(new URL("../../", import.meta.url));

  // Playwright's own list of names, with no browser and no server.
  async function listed(...options: string[]): Promise<string[]> {
    const { stdout } = await promisify(execFile)(
      "node_modules/.bin/playwright",
      ["test", "--list", ...options],
      { cwd: web, maxBuffer: 16 * 1024 * 1024 },
    );
    return stdout.split("\n").filter(line => / › .+\.spec\.ts:\d+:\d+ › /.test(line)).map(line => line.trim()).sort();
  }

  it("together list every browser test once", { timeout: 180_000 }, async () => {
    const all = await listed();
    const parts = await Promise.all([1, 2, 3, 4].map(part => listed(`--shard=${part}/4`)));
    expect(all.length).toBeGreaterThan(400);
    for (const part of parts) expect(part.length).toBeGreaterThan(0);
    expect(parts.flat().sort()).toEqual(all);
    expect(new Set(all).size).toBe(all.length);
  });
});
