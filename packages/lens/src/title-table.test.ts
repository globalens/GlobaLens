/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import { decodeCityTitles } from "./title-table.js";

const bytes = new Uint8Array(readFileSync(new URL("../tests/fixtures/titles.arrow", import.meta.url)));
test("decodes publisher cell titles, original Unicode, nullable URLs and copy hashes", () => {
  const rows = decodeCityTitles(bytes, 4);
  expect(rows.map(r => r.key)).toEqual([1, 2, 3, 4]);
  expect(rows[0]?.hash).toMatch(/^[0-9a-f]{16}$/);
  expect(rows[1]?.hash).toBe(rows[0]?.hash);
  expect(rows[2]).toMatchObject({ iv: 123456, title: "تقرير تجريبي", url: null, t: 90, lang: 255 });
  expect(rows[0]?.outlet).toBe("first.example");
  expect(rows[0]?.url).toBe("https://first.example/example");
  expect(() => decodeCityTitles(bytes, 10)).toThrow();
});
