import {readFileSync} from "node:fs";
import {expect, test, vi} from "vitest";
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
  expect((await localityForCap(createLensCap(139.749,35.687,25/6371)))?.names).toEqual(["Tokyo","Tokio","東京","东京","Japan"]);
  expect(await localityForCap(createLensCap(139.6,35.687,1/6371))).toBeUndefined();
  expect(await localityForCap(createLensCap(-144,0,3000/6371))).toBeUndefined();
});

test("the town that names a small ring leads its list too", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async path => new Response(readFileSync(new URL("../../public" + String(path), import.meta.url)))));
  const locality = await localityForCap(createLensCap(-122.3,37.57,13/6371));
  expect(locality?.names[0]).toBe("San Mateo");
  expect(locality?.city("Library reopens in San Mateo")).toBe(true);
  expect(locality?.city("Library reopens in San Francisco")).toBe(false);
  vi.unstubAllGlobals();
});

test("the states of a city's country are names of places too, but not their abbreviations", async () => {
  const names = (await localityForCap(createLensCap(-87.63,41.88,25/6371)))?.names;
  expect(names?.[0]).toBe("Chicago");
  expect(names).toEqual(expect.arrayContaining(["United States of America","USA","Illinois","West Virginia"]));
  for (const word of ["Ill.","Miss.","OR"]) expect(names).not.toContain(word);
});

test("a local festival can lead while a clearly qualified namesake cannot", () => {
  const cairo = localityMatcher("Cairo", "Egypt");
  expect(cairo("Youth orchestra opens the Cairo Film Festival")).toBe(true);
  expect(cairo("Library renovation in Cairo, NY receives a grant")).toBe(false);
  expect(cairo("School opens in Cairo (New York) this week")).toBe(false);
  expect(cairo("Town of Cairo approves budget in New York")).toBe(false);
});

test("a comma after the city does not hide a story that is located there", () => {
  const cairo = localityMatcher("Cairo", "Egypt");
  for (const title of ["Fire in Cairo, Egypt kills three", "Explosion in Cairo, Reuters reports", "Meeting in Cairo (Egypt) on Tuesday",
    "Talks in Cairo, Hamas says, will resume", "Talks in Cairo, UN officials say", "Talks in Cairo, or so they say"]) {
    expect(cairo(title)).toBe(true);
  }
  expect(localityMatcher("Paris", "France")("Strike in Paris, France disrupts trains")).toBe(true);
  expect(localityMatcher("Paris", "France")("Strike in Paris, in the morning")).toBe(true);
  expect(localityMatcher("London", "United Kingdom")("Protest in London, England over rents")).toBe(true);
});

test("a subdivision of another country marks a namesake that cannot lead", () => {
  const cairo = localityMatcher("Cairo", "Egypt");
  for (const title of ["Library renovation in Cairo, NY receives a grant", "Budget in Cairo, N.Y., rises", "School opens in Cairo, Ga.",
    "Flood hits Cairo, Illinois", "School opens in Cairo (New York) this week", "Fair opens in Cairo, Greene County, New York"]) {
    expect(cairo(title)).toBe(false);
  }
  for (const title of ["Tornado in Paris, Texas destroys homes", "Crash in Paris, Tenn., kills two", "Fair opens in Paris, Ontario"]) {
    expect(localityMatcher("Paris", "France")(title)).toBe(false);
  }
  expect(localityMatcher("London", "United Kingdom")("Protest in London, Ont., over rents")).toBe(false);
  expect(localityMatcher("Perth", "United Kingdom")("Fire in Perth, Western Australia")).toBe(false);
  expect(localityMatcher("Birmingham", "United States of America")("Shooting in Birmingham, England")).toBe(false);
});

test("a subdivision of the city's own country, or the country itself, confirms it", () => {
  expect(localityMatcher("Birmingham", "United States of America")("Shooting in Birmingham, Alabama")).toBe(true);
  expect(localityMatcher("Perth", "Australia")("Fire in Perth, Western Australia")).toBe(true);
  expect(localityMatcher("Birmingham", "United Kingdom")("Shooting in Birmingham, Alabama")).toBe(false);
  // The capital of the country Georgia is not a namesake of the American state's towns.
  expect(localityMatcher("Tbilisi", "Georgia")("Rally in Tbilisi, Georgia")).toBe(true);
});

test("a country name that is mostly a US state in English is no evidence for its capital", async () => {
  const georgia = await localityForCap(createLensCap(44.79, 41.72, 25 / 6371));
  expect(georgia?.city).toBeTypeOf("function");
  expect(georgia?.country).toBeUndefined();
  expect((await localityForCap(createLensCap(31.24, 30.04, 25 / 6371)))?.country).toBeTypeOf("function");
});

test("a city that stands without a country gives no country to look for", async () => {
  const berbera = await localityForCap(createLensCap(45.02,10.44,25/6371));
  expect(berbera?.city("Harbour lights return in Berbera")).toBe(true);
  expect(berbera?.country).toBeUndefined();
});

test("a country is named by its everyday names too", () => {
  const uk = localityMatcher("United Kingdom", "United Kingdom");
  for (const title of ["Violin maker held in Britain", "Violin maker held in UK on suspicion of forgery", "Rail strike ends across the U.K.",
    "Rail strike ends in the United Kingdom", "UK: rail strike ends"]) expect(uk(title), title).toBe(true);
  for (const title of ["Violin maker held in Brittany", "Violin maker held in New Britain", "Shares in UK-based firm rise", "Shares in Britain First Bank rise"]) {
    expect(uk(title), title).toBe(false);
  }
  const usa = localityMatcher("United States of America", "United States of America");
  for (const title of ["Apple harvest grows in the United States", "Apple harvest grows in US", "Apple harvest grows across the U.S."]) expect(usa(title), title).toBe(true);
  for (const title of ["Put your faith in us", "Apples in U.S. Steel canteens"]) expect(usa(title), title).toBe(false);
  expect(localityMatcher("United Arab Emirates", "United Arab Emirates")("Talks open in the UAE")).toBe(true);
  expect(localityMatcher("Philippines", "Philippines")("Ferries return in the Philippines")).toBe(true);
  // A city takes no article, and its country's other names say nothing about the city.
  expect(localityMatcher("London", "United Kingdom")("Violin maker held in Britain")).toBe(false);
});
