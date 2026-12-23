import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import { distanceKm, nearestCity, nearestPlace, readRegions, readTowns, regionByCode, searchPlaces, zoneAnchor, nearbyCity, type TownFile } from "./places";
import { MAX_APERTURE_KM, MIN_APERTURE_KM } from "./geometry";
import { linkedRegion } from "./picked-place";
import { formatCoordinates, nearestNewsPoint } from "./news-point";
import index from "./place-index.json";
import townFile from "../../public/place-names/towns.json";
import regionFile from "../../public/place-names/regions.json";

test("place search accepts accents, city and country names, and excludes blank queries", () => {
  expect(searchPlaces(" ")).toEqual([]);
  expect(searchPlaces("sao paulo")[0]?.name).toContain("São Paulo");
  expect(searchPlaces("Japan")[0]?.name).toBe("Japan");
  expect(searchPlaces("Tokyo")[0]?.longitude).toBeCloseTo(139.75, 0);
});

test("time zones locate both hemispheres and half-hour zones without device location", () => {
  for (const [zone, lat, lon] of [
    ["America/Los_Angeles",34,-118], ["Australia/Sydney",-34,151], ["Asia/Kolkata",23,88],
    ["Europe/Kyiv",50,30], ["Pacific/Auckland",-37,175], ["Asia/Tokyo",36,140],
  ] as const) {
    const anchor = zoneAnchor(zone, 0);
    expect(Math.abs(anchor.latitude - lat)).toBeLessThan(2);
    expect(Math.abs(anchor.longitude - lon)).toBeLessThan(2);
  }
});

test("the closest published point crosses the date line, respects language and handles an empty day", () => {
  const rad = (deg: number) => deg * Math.PI / 180;
  const vectors = Float32Array.from([130, -179].flatMap(lon => [Math.cos(rad(lon)),Math.sin(rad(lon)),0]));
  const batches = [{ vectors, languages: Uint8Array.of(1, 2) }];
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, null)?.longitude).toBeCloseTo(-179);
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, 1)?.longitude).toBeCloseTo(130);
  const ring = createLensCap(179, 0, rad(5));
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, null, ring)?.longitude).toBeCloseTo(130);
  expect(nearestNewsPoint(batches, {latitude:0,longitude:179}, 2, ring)).toBeNull();
  expect(nearestNewsPoint([], {latitude:0,longitude:0}, null)).toBeNull();
});

test("coastal news points have a local name even where a small-scale land polygon misses the city", () => {
  expect(nearbyCity(-73.98,40.76)?.name).toContain("New York");
  expect(nearbyCity(174.73,-36.85)?.name).toContain("Auckland");
  expect(nearbyCity(-144,0)).toBeNull();
});

test("coordinates identify both hemispheres for points outside the city catalogue", () => {
  expect(formatCoordinates(20, 30)).toBe("20.00° N 30.00° E");
  expect(formatCoordinates(-45.123, -144.567)).toBe("45.12° S 144.57° W");
});

const files = new Map<string, string[]>();
const read = (script: string) => {
  const rows = files.get(script) ?? JSON.parse(readFileSync(new URL("../../public/place-names/" + script + ".json", import.meta.url), "utf8")) as string[];
  files.set(script, rows);
  return rows;
};
const scripts = ["arabic", "bengali", "cyrillic", "devanagari", "greek", "han", "hangul", "hebrew", "latin"];

test("words that are not a place name never answer as one", () => {
  const names = {cities:read("latin"), countries:new Map<string,string[]>()};
  for (const word of ["war", "oil", "ai", "rain", "election", "sam", "pristine", "canton"]) {
    expect(searchPlaces(word, names).filter(place => place.exact), word).toEqual([]);
  }
  expect(searchPlaces("oil", names)).toEqual([]);
  expect(searchPlaces("ai", names).map(place => place.name).join()).not.toContain("Taiwan");
  expect(searchPlaces("war", names).map(place => place.name)).toEqual(["Warsaw, Poland", "Warri, Nigeria", "Varanasi, India", "Varna, Bulgaria"]);
});

test("a small place whose name is an everyday word is listed, but Enter does not go there", () => {
  for (const [word, name] of [["orange","Orange, Australia"], ["mary","Mary, Turkmenistan"], ["male","Malé, Maldives"], ["troll","Troll, Antarctica"]] as const) {
    const [first] = searchPlaces(word);
    expect(first, word).toMatchObject({name, exact:false});
  }
  // Its own accent, its country, or a place people do mean by the word still goes there.
  expect(searchPlaces("Malé")[0]).toMatchObject({name:"Malé, Maldives", exact:true});
  expect(searchPlaces("Orange, Australia")[0]).toMatchObject({name:"Orange, Australia", exact:true});
  for (const word of ["turkey", "phoenix", "chad"]) expect(searchPlaces(word)[0]?.exact, word).toBe(true);
});

test("a Hindi nasal can be a letter or a dot, and Persian and Urdu letters match Arabic ones", () => {
  for (const [script, typed, name] of [["devanagari","मुंबई","Mumbai, India"], ["devanagari","मुम्बई","Mumbai, India"],
    ["arabic","كراچي","Karachi, Pakistan"], ["arabic","کراچی","Karachi, Pakistan"]] as const) {
    expect(searchPlaces(typed, {cities:read(script), countries:new Map<string,string[]>()})[0], typed).toMatchObject({name, exact:true});
  }
});

test("the short name of a large city goes there", () => {
  for (const [script, typed, name] of [["hebrew","תל אביב","Tel Aviv, Israel"], ["hangul","도쿄","Tokyo, Japan"], ["hangul","평양","Pyongyang, North Korea"], ["han","华盛顿","Washington, United States"],
    ["arabic","مكة","Mecca, Saudi Arabia"], ["devanagari","न्यूयॉर्क","New York City, United States"], ["devanagari","पेरिस","Paris, France"],
    ["devanagari","मॉस्को","Moscow, Russia"], ["devanagari","बेंगलुरु","Bengaluru, India"], ["cyrillic","Мінск","Minsk, Belarus"]] as const) {
    expect(searchPlaces(typed, {cities:read(script), countries:new Map<string,string[]>()})[0], typed).toMatchObject({name, exact:true});
  }
});

test("a slip of one letter offers the nearest place, and a short or distant word offers none", () => {
  const names = {cities:read("latin"), countries:new Map<string,string[]>()};
  for (const [typed, name] of [["Berln","Berlin, Germany"], ["Pariss","Paris, France"], ["Lodnon","London, United Kingdom"], ["Germny","Germany"]] as const) {
    expect(searchPlaces(typed, names), typed).toEqual([]);
    expect(nearestPlace(typed)?.name, typed).toBe(name);
  }
  for (const word of ["oik", "tariffs", "Lnodno"]) expect(nearestPlace(word), word).toBeNull();
});

test("a real place that is not in the list gets no other place offered", () => {
  // Each is one letter from a listed place, or from its name in another language.
  for (const word of ["Taos", "Davos", "Okhla", "Nile", "Shap", "Hubei", "Rampur", "Greene", "Hainan", "Samaria",
    "Charlestown", "Montpelier", "Rayleigh", "Chiang Rai", "Zhangjiang", "Yunlin", "Indre", "Guigang", "Icheon", "Palanga", "media"]) expect(nearestPlace(word), word).toBeNull();
  // One letter from Niger is a slur, so that country is never offered.
  expect(nearestPlace("Nigerr")?.name).not.toBe("Niger");
});

test("a city carries the country that GDELT gives it, so that the heading and the headlines agree", () => {
  for (const [longitude, latitude, name] of [[34.17,44.5,"Yalta, Ukraine"], [36.47,45.36,"Kerch, Ukraine"],
    [-13.2,27.15,"Laayoune, Western Sahara"], [44.07,9.56,"Hargeisa, Somalia"], [35.21,31.78,"Jerusalem, Israel"],
    // The one exception to the rule: Palestinian cities say Palestine, as the United Nations lists them.
    [34.45,31.5,"Gaza City, Palestine"], [35.1,31.53,"Hebron, Palestine"],
    // GDELT names no place at these two, so they stand alone.
    [45.02,10.44,"Berbera"], [-9.65,26.12,"Bir Lehlou"],
    // This city is also a region of its own, and our two sources disagree about its country.
    [33.46,44.6,"Sevastopol"],
    // Natural Earth says Senegal and France.
    [-13.5,16.15,"Kaédi, Mauritania"], [55.45,-20.88,"Saint-Denis, Réunion"]] as const) {
    expect(nearbyCity(longitude,latitude)?.name).toBe(name);
  }
  expect(searchPlaces("Berbera")).toEqual([expect.objectContaining({name:"Berbera", exact:true})]);
  expect(searchPlaces("Sevastopol, Russia")).toEqual([]);
});

test("large cities and places in the news that Natural Earth's list lacks are found", () => {
  const latin = {cities:read("latin"), countries:new Map<string,string[]>()};
  for (const [typed, name, longitude, latitude] of [["Cologne","Cologne, Germany",6.96,50.94], ["Köln","Cologne, Germany",6.96,50.94],
    ["Giza","Giza, Egypt",31.21,30.01], ["Haifa","Haifa, Israel",35,32.82], ["Luhansk","Luhansk, Ukraine",39.3,48.57], ["Lugansk","Luhansk, Ukraine",39.3,48.57],
    ["Jenin","Jenin, Palestine",35.3,32.46], ["Liverpool","Liverpool, United Kingdom",-2.99,53.41], ["Yokohama","Yokohama, Japan",139.64,35.44],
    ["Rafah","Rafah, Palestine",34.25,31.29], ["Lodz","Łódź, Poland",19.46,51.76]] as const) {
    const [first] = searchPlaces(typed, latin);
    expect(first, typed).toMatchObject({name, exact:true});
    expect(Math.abs((first?.longitude ?? 0) - longitude), typed).toBeLessThan(0.1);
    expect(Math.abs((first?.latitude ?? 0) - latitude), typed).toBeLessThan(0.1);
  }
  for (const [script, typed, name] of [["hebrew","חיפה","Haifa, Israel"], ["arabic","رفح","Rafah, Palestine"], ["cyrillic","Луганськ","Luhansk, Ukraine"], ["han","横浜","Yokohama, Japan"]] as const) {
    expect(searchPlaces(typed, {cities:read(script), countries:new Map<string,string[]>()})[0], typed).toMatchObject({name, exact:true});
  }
  for (const word of ["nice", "mobile", "van", "split", "cork", "flint", "providence"]) {
    expect(searchPlaces(word)[0], word).toMatchObject({exact:false});
    expect(searchPlaces(word)[0]?.name.toLowerCase(), word).toMatch(new RegExp("^" + word + ", "));
  }
});

test("two cities with one name in one country show their province", () => {
  // The larger one, in Jiangsu, comes first.
  expect(searchPlaces("suzhou").map(place => place.name)).toEqual(["Suzhou, Jiangsu, China", "Suzhou, Anhui, China"]);
  expect(searchPlaces("niamey").map(place => place.name)).toEqual(["Niamey, Niger"]);
  expect(searchPlaces("maradi")[0]?.name).toBe("Maradi, Niger");
});

test("a country follows the cities that begin with the text when its own name does not", () => {
  const names = {cities:read("latin"), countries:new Map([["Montenegro",["Muntenegru"]]])};
  const found = searchPlaces("mun", names).map(place => place.name);
  expect(found[0]).toBe("Munich, Germany");
  expect(found.indexOf("Montenegro")).toBeGreaterThan(0);
});

test("vowel signs count in Hindi and Bengali names", () => {
  // Each wrong word differs from the city beside it only in its vowel signs.
  for (const [script, right, wrong] of [["devanagari","दिल्ली","दुल्ला"], ["bengali","মুম্বই","মম্বই"]] as const) {
    const names = {cities:read(script), countries:new Map<string,string[]>()};
    expect(searchPlaces(right, names)[0]?.exact, right).toBe(true);
    expect(searchPlaces(wrong, names), wrong).toEqual([]);
  }
});

test("a city answers to its old, foreign and native spellings", () => {
  for (const [script, typed, name] of [
    ["latin","kiev","Kyiv, Ukraine"], ["latin","Moskau","Moscow, Russia"], ["cyrillic","Київ","Kyiv, Ukraine"],
    ["han","東京","Tokyo, Japan"], ["han","名古屋","Nagoya, Japan"], ["arabic","القاهرة","Cairo, Egypt"],
    ["devanagari","दिल्ली","Delhi, India"], ["hangul","서울","Seoul, South Korea"], ["greek","Αθήνα","Athens, Greece"],
  ] as const) {
    const [first] = searchPlaces(typed, {cities:read(script), countries:new Map()});
    expect([typed, first?.name, first?.exact]).toEqual([typed, name, true]);
  }
});

test("a country can follow the city, and its own names lead to it", () => {
  const names = {cities:[], countries:new Map([["Germany",["Deutschland"]], ["United Kingdom",["UK"]]])};
  expect(searchPlaces("deutschland", names)[0]).toMatchObject({name:"Germany", exact:true});
  expect(searchPlaces("London UK", names)[0]).toMatchObject({name:"London, United Kingdom", exact:true});
  expect(searchPlaces("Paris, France")[0]).toMatchObject({name:"Paris, France", exact:true});
  expect(searchPlaces("york")[0]?.name).toContain("New York");
});

test("each script's file has one row per city and stays small", () => {
  for (const script of scripts) {
    expect(read(script), script).toHaveLength(index.name.length);
    expect(gzipSync(JSON.stringify(read(script))).length, script).toBeLessThan(28_000);
  }
});

test("every point on the map has a nearest city and the distance to it", () => {
  expect(nearestCity(-0.12, 51.5)).toMatchObject({ city: "London" });
  expect(nearestCity(-0.12, 51.5).km).toBeLessThan(5);
  expect(nearestCity(-130.08, -25.07).km).toBeGreaterThan(1000);
  expect(distanceKm(0, 0, 180, 0)).toBeCloseTo(Math.PI * 6371, 0);
  expect(distanceKm(179.5, 0, -179.5, 0)).toBeCloseTo(111.2, 0);
});

const towns = readTowns(townFile as TownFile);
const everyName = (script: string) => ({cities:read(script), towns:read("towns-" + script), countries:new Map<string,string[]>()});

test("the search finds towns that name no area", () => {
  for (const [typed, name, longitude, latitude] of [["Reading","Reading, United Kingdom",-0.98,51.47], ["Key West","Key West, United States",-81.78,24.56],
    ["Bergamo","Bergamo, Italy",9.67,45.7], ["Chiang Rai","Chiang Rai, Thailand",99.83,19.91], ["Los Alamos","Los Alamos, United States",-106.3,35.89]] as const) {
    expect(searchPlaces(typed), typed).toEqual([]);
    const [first] = searchPlaces(typed, null, towns);
    expect(first?.name, typed).toBe(name);
    expect(distanceKm(first?.longitude ?? 0, first?.latitude ?? 0, longitude, latitude), typed).toBeLessThan(10);
  }
  // The headings are made from the cities alone.
  expect(nearbyCity(-81.78,24.56)).toBeNull();
});

test("a name that a city and a town share goes to the city", () => {
  for (const [typed, name] of [["London","London, United Kingdom"], ["Paris","Paris, France"], ["Cambridge","Cambridge, United Kingdom"], ["Birmingham","Birmingham, United Kingdom"],
    ["San José","San Jose, United States"], ["Santiago","Santiago, Chile"], ["Hyderabad","Hyderabad, India"], ["York","York, United Kingdom"]] as const) {
    expect(searchPlaces(typed, everyName("latin"), towns)[0], typed).toMatchObject({name, exact:true});
  }
});

test("places with one name show their state or province, and it can be typed", () => {
  const names = searchPlaces("Springfield", null, towns).map(place => place.name);
  expect(names[0]).toBe("Springfield, Illinois, United States");
  expect(names).toEqual(expect.arrayContaining(["Springfield, Massachusetts, United States", "Springfield, Missouri, United States"]));
  expect(new Set(names).size).toBe(names.length);
  for (const typed of ["Portland, Maine", "Portland Maine", "Portland, Maine, United States of America"]) {
    expect(searchPlaces(typed, null, towns)[0], typed).toMatchObject({name:"Portland, Maine, United States", exact:true});
  }
  expect(searchPlaces("Key West", null, towns)[0]?.name).toBe("Key West, United States");
});

test("no two places in the list look the same", () => {
  const shown = towns.rows.map(([name, country, , , , , area]) => [name, area, country].join("|"));
  expect(shown.filter((name, i) => shown.indexOf(name) !== i)).toEqual([]);
});

test("a town whose name is a word is listed, but Enter does not go there", () => {
  for (const word of ["reading", "price", "independence", "marathon", "hail", "progress"]) {
    const [first] = searchPlaces(word, everyName("latin"), towns);
    expect(first, word).toMatchObject({exact:false});
    expect(first?.name.toLowerCase(), word).toMatch(new RegExp("^" + word + ", "));
  }
  for (const word of ["strike", "flood", "come", "save", "human", "war", "oil", "fire", "vote"]) {
    expect(searchPlaces(word, everyName("latin"), towns).filter(place => place.exact), word).toEqual([]);
  }
  // With its country it is no word.
  expect(searchPlaces("Reading, United Kingdom", null, towns)[0]).toMatchObject({name:"Reading, United Kingdom", exact:true});
});

test("a town answers to its native spelling, and carries GDELT's country", () => {
  for (const [script, typed, name] of [["greek","Καβάλα","Kavala, Greece"], ["cyrillic","Ковель","Kovel, Ukraine"], ["hangul","여수","Yeosu, South Korea"]] as const) {
    expect(searchPlaces(typed, everyName(script), towns)[0], typed).toMatchObject({name, exact:true});
  }
  // Natural Earth puts Saint-Louis in Mauritania and Mandera in Somalia, and Yevpatoria in Russia.
  for (const [typed, name] of [["Saint-Louis, Senegal","Saint-Louis, Senegal"], ["Mandera","Mandera, Kenya"], ["Yevpatoria","Yevpatoria, Ukraine"]] as const) {
    expect(searchPlaces(typed, null, towns)[0], typed).toMatchObject({name, exact:true});
  }
});

test("a name that nobody means by itself is listed, but Enter does not go there", () => {
  for (const [typed, name] of [["Florida","Florida, Uruguay"], ["Manhattan","Manhattan, United States"], ["luck","Lutsk, Ukraine"], ["elk","Ełk, Poland"],
    ["campaña","Campana, Argentina"], ["campana","Campana, Argentina"], ["Cómo","Como, Italy"], ["como","Como, Italy"], ["paro","Paro, Bhutan"]] as const) {
    const found = searchPlaces(typed, everyName("latin"), towns);
    expect(found.map(place => place.name), typed).toContain(name);
    expect(found.filter(place => place.exact), typed).toEqual([]);
  }
  // Written as only the city is, or with its country, it is the place.
  for (const [typed, name] of [["Łuck","Lutsk, Ukraine"], ["Ełk","Ełk, Poland"], ["Florida, Uruguay","Florida, Uruguay"]] as const) {
    expect(searchPlaces(typed, everyName("latin"), towns)[0], typed).toMatchObject({name, exact:true});
  }
});

test("Saint-Georges in French Guiana shows no Brazilian state", () => {
  expect(searchPlaces("Saint-Georges", null, towns).map(place => place.name)).toEqual(expect.arrayContaining(["Saint-Georges, French Guiana", "Saint-Georges, Québec, Canada"]));
});

test("the towns' files have one row per town and stay small", () => {
  for (const column of ["country","area","longitude","latitude"] as const) expect(townFile[column], column).toHaveLength(townFile.name.length);
  expect(townFile.cityAreas).toHaveLength(index.name.length);
  expect(gzipSync(JSON.stringify(townFile)).length).toBeLessThan(110_000);
  for (const script of scripts) {
    expect(read("towns-" + script), script).toHaveLength(townFile.name.length);
    expect(gzipSync(JSON.stringify(read("towns-" + script))).length, script).toBeLessThan(100_000);
    // places.ts joins each list with semicolons to fold it at once.
    expect([...read(script), ...read("towns-" + script), ...read("regions-" + script)].filter(row => row.includes(";")), script).toEqual([]);
  }
});

test("the states' files have one row per state, stay small and give every ring a size the globe can show", () => {
  for (const column of ["kind","code","country","longitude","latitude","radius"] as const) expect(regionFile[column], column).toHaveLength(regionFile.name.length);
  expect(gzipSync(JSON.stringify(regionFile)).length).toBeLessThan(45_000);
  for (const script of scripts) {
    expect(read("regions-" + script), script).toHaveLength(regionFile.name.length);
    expect(gzipSync(JSON.stringify(read("regions-" + script))).length, script).toBeLessThan(55_000);
  }
  for (const radius of regionFile.radius) {
    expect(radius).toBeGreaterThanOrEqual(MIN_APERTURE_KM);
    expect(radius).toBeLessThanOrEqual(MAX_APERTURE_KM);
  }
});

test("every state has a code of its own that a link can carry", () => {
  expect(new Set(regionFile.code).size).toBe(regionFile.name.length);
  for (const code of regionFile.code) expect(linkedRegion(new URL("https://example.test/?region=" + code)), code).toBe(code);
  const regions = readRegions(regionFile);
  for (const [code, name] of [["US-FL","Florida, United States"], ["GB-KENT","Kent, United Kingdom"], ["ES-CT","Catalonia, Spain"], ["XX-CRIMEA","Crimea"]] as const) {
    expect(regionByCode(code, regions)?.name).toBe(name);
  }
  expect(regionByCode("US-ZZ", regions)).toBeNull();
});

test("the towns lie in the ring of their own state", () => {
  // Both files are made apart. A wrong name or a wrong ring for a state shows here.
  const rows = new Map(readRegions(regionFile).rows.map(({place, country}, i) => [regionFile.name[i] + "/" + country, place]));
  let known = 0, inside = 0;
  townFile.name.forEach((_, i) => {
    const place = rows.get((townFile.areas[townFile.area[i] ?? -1] ?? "") + "/" + (townFile.countries[townFile.country[i] ?? -1] ?? ""));
    if (!place) return;
    known++;
    if (distanceKm(place.longitude, place.latitude, (townFile.longitude[i] ?? 0) / 1000, (townFile.latitude[i] ?? 0) / 1000) <= place.radiusKm) inside++;
  });
  expect(known).toBeGreaterThan(3_000);
  expect(inside / known).toBeGreaterThan(.99);
});

test("no province name is damaged", () => {
  // Natural Earth writes "B?c Giang", "TZbessa" and "HuOla" for some towns' provinces.
  const names = [...townFile.areas, ...regionFile.name];
  expect(names.filter(name => /[?\uFFFD]|^\p{Lu}\p{Lu}\p{Ll}|\p{Ll}{2}\p{Lu}\p{Ll}/u.test(name) && !/^(Ha|Kwa)\p{Lu}/u.test(name))).toEqual([]);
});
