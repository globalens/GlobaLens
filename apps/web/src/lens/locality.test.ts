import {expect, test} from "vitest";
import {createLensCap} from "@globalens/lens/cap";
import {localityForCap, localityMatcher} from "./locality";

test("requires geographic context for a complete city name or a verified local spelling", () => {
  const tokyo = localityMatcher("Tokyo", "Japan");
  for (const title of ["Premiere at Tokyo Film Festival", "Schools in Tokyo reopen", "東京・八重洲で展示", "東京都が計画を公表"]) {
    expect(tokyo(title)).toBe(true);
  }
  for (const title of ["Tokyo Electric reports earnings", "Bank of Tokyo reports earnings", "Shares in Tokyo Electric rise",
    "A concert in Tokyoland", "西東京都市計画について", "Music charts: ‘Yes! 東京’", "Budget passes | Tokyo: news"]) {
    expect(tokyo(title)).toBe(false);
  }
  const la = localityMatcher("Los Angeles", "United States of America");
  expect(la("A plan backed by L.A. Council")).toBe(true);
  for (const title of ["La ciudad publica un plan", "LA LA Land", "News from LAX", "Shares in L.A.X. surge"]) {
    expect(la(title)).toBe(false);
  }
  const london = localityMatcher("London", "United Kingdom");
  expect(london("Services reopen in London")).toBe(true);
  expect(london("Services reopen in Londonderry")).toBe(false);
  expect(london("Shares in London-based firm rise")).toBe(false);
  expect(london("Late closing | In London today")).toBe(false);
});

test("does not apply aliases to a namesake in a different country", () => {
  expect(localityMatcher("London", "Canada")("Trains resume à Londres")).toBe(false);
  expect(localityMatcher("Mexico City", "Mexico")("Transporte en CDMX")).toBe(true);
});

test("requires the catalogued centre to be inside the ring and within the named-place radius", async () => {
  expect(await localityForCap(createLensCap(139.749,35.687,25/6371))).toBeTypeOf("function");
  expect(await localityForCap(createLensCap(139.6,35.687,1/6371))).toBeUndefined();
  expect(await localityForCap(createLensCap(-144,0,3000/6371))).toBeUndefined();
});
