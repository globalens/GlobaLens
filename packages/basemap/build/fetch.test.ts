import { describe, expect, test } from "vitest";

import sources from "./sources.json" with { type: "json" };
import { naturalEarthFiles, verified } from "./fetch.ts";

describe("naturalEarthFiles", () => {
  test("reads Natural Earth at its release commit, never at a branch", () => {
    const files = naturalEarthFiles(sources);
    expect(files.map((file) => file.name)).toEqual(["countries", "adm1"]);
    for (const file of files) {
      expect(file.url).toBe(
        `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${sources.naturalEarth.commit}/${sources.naturalEarth.files[file.name].path}`,
      );
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(sources.naturalEarth.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test("refuses sources.json without a commit or a digest", () => {
    expect(() => naturalEarthFiles({ naturalEarth: { ...sources.naturalEarth, commit: "master" } })).toThrow(/commit/);
    const files = { ...sources.naturalEarth.files, adm1: { ...sources.naturalEarth.files.adm1, sha256: "" } };
    expect(() => naturalEarthFiles({ naturalEarth: { ...sources.naturalEarth, files } })).toThrow(/adm1/);
  });
});

describe("verified", () => {
  // SHA-256("hello")
  const hello = new TextEncoder().encode("hello");
  const digest = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

  test("passes bytes whose SHA-256 and size are the pinned ones", () => {
    expect(verified(hello, { name: "countries", sha256: digest, bytes: 5 })).toBe(hello);
  });

  test("refuses anything else", () => {
    expect(() => verified(hello, { name: "countries", sha256: "0".repeat(64), bytes: 5 })).toThrow(/countries: SHA-256/);
    expect(() => verified(hello, { name: "adm1", sha256: digest, bytes: 6 })).toThrow(/adm1: 5 bytes, expected 6/);
  });
});
