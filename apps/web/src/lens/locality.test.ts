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

test("recognizes municipal decisions when the city itself is the subject", () => {
  const match = localityMatcher("San Francisco", "United States of America");
  expect(match("San Francisco just approved a new bus route")).toBe(true);
  expect(match("San Francisco has adopted an accessibility ordinance")).toBe(true);
  expect(match("San Francisco 49ers approve new coaching contract")).toBe(false);
  expect(match("Bank of San Francisco just approved a loan")).toBe(false);
});

test("does not apply aliases to a namesake in a different country", () => {
  expect(localityMatcher("London", "Canada")("Trains resume à Londres")).toBe(false);
  expect(localityMatcher("Mexico City", "Mexico")("Transporte en CDMX")).toBe(true);
});

test("requires the catalogued centre to be inside the ring and within the named-place radius", async () => {
  expect((await localityForCap(createLensCap(139.749,35.687,25/6371)))?.city).toBeTypeOf("function");
  expect(await localityForCap(createLensCap(139.6,35.687,1/6371))).toBeUndefined();
  expect(await localityForCap(createLensCap(-144,0,3000/6371))).toBeUndefined();
});

test("a local festival can lead while a clearly qualified namesake cannot", () => {
  const cairo = localityMatcher("Cairo", "Egypt");
  expect(cairo("Youth orchestra opens the Cairo Film Festival")).toBe(true);
  expect(cairo("Library renovation in Cairo, NY receives a grant")).toBe(false);
  expect(cairo("School opens in Cairo (New York) this week")).toBe(false);
  expect(cairo("Town of Cairo approves budget in New York")).toBe(false);
});
