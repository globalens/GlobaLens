// What a stranger types and where the search takes them. The first answers are written down here, with
// the files that visitors download, so that new names cannot push a right answer away unnoticed.
import {readFileSync} from "node:fs";
import {beforeAll, afterAll, expect, test, vi} from "vitest";
import {distanceKm, enterGoesTo, nearestPlace, searchPlaces, type PlaceHit, type Regions, type Towns} from "../globe/places";
import {allPlaceNames, placeNames, placeRegions, placeTowns} from "./place-names";

let towns: Towns, regions: Regions;
beforeAll(async () => {
  vi.stubGlobal("fetch", (address: string) => Promise.resolve(
    new Response(readFileSync(new URL("../../public" + address, import.meta.url), "utf8"))));
  [towns, regions] = await Promise.all([placeTowns(), placeRegions()]);
});
afterAll(() => {vi.unstubAllGlobals();});
const search = async (typed: string): Promise<PlaceHit[]> => searchPlaces(typed, await allPlaceNames(typed), towns, regions);

/** Typed, the first answers in order. Enter goes to the first one. */
const goesTo: readonly (readonly [typed: string, ...answers: string[]])[] = [
  // States and provinces that are the best-known place of their name.
  ["Florida", "Florida, United States"], ["florida", "Florida, United States"], ["California", "California, United States"],
  ["Texas", "Texas, United States"], ["Montana", "Montana, United States"], ["Virginia", "Virginia, United States"],
  ["Alaska", "Alaska, United States"], ["Hawaii", "Hawaii, United States"], ["Ontario", "Ontario, Canada"],
  ["British Columbia", "British Columbia, Canada"], ["Queensland", "Queensland, Australia"], ["New South Wales", "New South Wales, Australia"],
  ["Bavaria", "Bavaria, Germany"], ["Catalonia", "Catalonia, Spain"], ["Sicily", "Sicily, Italy"], ["Tuscany", "Tuscany, Italy"],
  ["Normandy", "Normandy, France"], ["Scotland", "Scotland, United Kingdom"], ["Wales", "Wales, United Kingdom"],
  ["England", "England, United Kingdom"], ["Northern Ireland", "Northern Ireland, United Kingdom"], ["Kent", "Kent, United Kingdom"], ["Cornwall", "Cornwall, United Kingdom"],
  ["Flanders", "Flanders, Belgium"], ["Kerala", "Kerala, India"], ["Tamil Nadu", "Tamil Nadu, India"], ["Sindh", "Sindh, Pakistan"],
  ["Balochistan", "Balochistan, Pakistan"], ["Guangdong", "Guangdong, China"], ["Tibet", "Tibet, China"], ["Xinjiang", "Xinjiang, China"],
  ["Hokkaido", "Hokkaido, Japan"], ["Okinawa", "Okinawa, Japan"], ["Bahia", "Bahia, Brazil"], ["Chiapas", "Chiapas, Mexico"],
  ["Khuzestan", "Khuzestan, Iran"], ["Darfur", "Darfur, Sudan"], ["Tigray", "Tigray, Ethiopia"], ["KwaZulu-Natal", "KwaZulu-Natal, South Africa"],
  ["Chechnya", "Chechnya, Russia"], ["Aceh", "Aceh, Indonesia"], ["North Kivu", "North Kivu, Congo (Kinshasa)"],
  // A name that several places share.
  ["New York", "New York City, United States", "New York, United States"], ["Georgia", "Georgia", "Georgia, United States"],
  ["Punjab", "Punjab, India", "Punjab, Pakistan"], ["Washington", "Washington, United States", "Washington State, United States"],
  ["Quebec", "Quebec City, Canada", "Quebec, Canada"], ["São Paulo", "São Paulo, Brazil", "São Paulo State, Brazil"],
  ["Luxembourg", "Luxembourg", "Luxembourg", "Luxembourg, Belgium"], ["Kharkiv", "Kharkiv, Ukraine", "Kharkiv Oblast, Ukraine"],
  // With the country, or with the word that tells the state from the city.
  ["U.S.", "United States of America"], ["U.S.A.", "United States of America"], ["U.K.", "United Kingdom"],
  ["Georgia, USA", "Georgia, United States"], ["Florida, United States", "Florida, United States"], ["Punjab, Pakistan", "Punjab, Pakistan"],
  ["Punjab Pakistan", "Punjab, Pakistan"], ["Washington State", "Washington State, United States"], ["New York State", "New York, United States"],
  // Other spellings.
  ["Bayern", "Bavaria, Germany"], ["Bavière", "Bavaria, Germany"], ["Cataluña", "Catalonia, Spain"], ["Catalunya", "Catalonia, Spain"],
  ["Sicilia", "Sicily, Italy"], ["Andalucía", "Andalusia, Spain"], ["Escocia", "Scotland, United Kingdom"], ["Sachsen", "Saxony, Germany"],
  ["Floride", "Florida, United States"], ["Québec", "Quebec City, Canada", "Quebec, Canada"], ["フロリダ", "Florida, United States"], ["フロリダ州", "Florida, United States"],
  ["Флорида", "Florida, United States"], ["广东", "Guangdong, China"], ["Бавария", "Bavaria, Germany"], ["كاليفورنيا", "California, United States"],
  ["पंजाब", "Punjab, India", "Punjab, Pakistan"], ["캘리포니아", "California, United States"], ["Βαυαρία", "Bavaria, Germany"],
  // The full name of a state that shares it with no other one.
  ["Rivers State", "Rivers State, Nigeria"], ["Delta State", "Delta State, Nigeria"], ["Red Sea State", "Red Sea State, Sudan"], ["Upper East Region", "Upper East Region, Ghana"],
  // Several places have the name, and this one is meant.
  ["Antioquia", "Antioquia, Colombia"], ["Nara", "Nara, Japan"], ["Zabul", "Zabul, Afghanistan"], ["Ararat", "Ararat, Armenia"], ["Huila", "Huila, Colombia"],
  ["پنجاب", "Punjab, Pakistan"],
  // Areas that are a group of states, and countries whose city our list marks as no capital.
  ["Kashmir", "Kashmir", "Jammu and Kashmir, India", "Azad Kashmir, Pakistan"], ["Kaschmir", "Kashmir"], ["کشمیر", "Kashmir"], ["Donbas", "Donbas, Ukraine"], ["Донбасс", "Donbas, Ukraine"],
  ["Siberia", "Siberia, Russia"], ["Alsace", "Alsace, France"], ["Patagonia", "Patagonia"], ["Kurdistan", "Kurdistan Region, Iraq"],
  ["Palestine", "Palestine"], ["فلسطين", "Palestine"], ["South Sudan", "South Sudan"], ["Greenland", "Greenland"], ["Grönland", "Greenland"],
  ["Puerto Rico", "Puerto Rico"], ["臺灣", "Taiwan"], ["台灣", "Taiwan"], ["臺北", "Taipei, Taiwan"], ["Bosnia", "Bosnia and Herzegovina"],
  // Disputed land: no country where our two sources disagree.
  ["Crimea", "Crimea"], ["Somaliland", "Somaliland"], ["Gaza Strip", "Gaza Strip, Palestine"], ["West Bank", "West Bank, Palestine"],
  // Right before there were states, and still right.
  ["London", "London, United Kingdom"], ["Paris", "Paris, France"], ["kiev", "Kyiv, Ukraine"], ["東京", "Tokyo, Japan"], ["Japan", "Japan"],
  ["Mexico", "Mexico"], ["Berlin", "Berlin, Germany"], ["Hamburg", "Hamburg, Germany"], ["Madrid", "Madrid, Spain"], ["Delhi", "Delhi, India"],
  ["Valencia, Spain", "Valencia, Spain"], ["Córdoba", "Córdoba, Argentina"], ["Santiago", "Santiago, Chile"], ["Birmingham", "Birmingham, United Kingdom"],
  ["York", "York, United Kingdom"], ["Portland, Maine", "Portland, Maine, United States"], ["Florida, Uruguay", "Florida, Uruguay"],
  ["Niger", "Niger"], ["Hong Kong", "Hong Kong, Hong Kong S.A.R."], ["Sevastopol", "Sevastopol"], ["Donetsk", "Donetsk, Ukraine"], ["Cologne", "Cologne, Germany"],
  ["UK", "United Kingdom"], ["Holland", "Netherlands"], ["Key West", "Key West, United States"],
  ["Vitória", "Vitoria, Brazil"], ["Vitoria", "Vitoria, Brazil"], ["Vitória, Brazil", "Vitoria, Brazil"], ["Guadalajara", "Guadalajara, Mexico"],
];

test("a whole name goes to the place most people mean", async () => {
  expect(goesTo.length).toBeGreaterThanOrEqual(40);
  for (const [typed, ...answers] of goesTo) {
    const found = await search(typed);
    expect(found.slice(0, answers.length).map(place => place.name), typed).toEqual(answers);
    expect(found[0]?.exact, typed).toBe(true);
  }
}, 30_000);

test("the start of a name offers the best-known places first", async () => {
  for (const [typed, ...answers] of [["flori", "Florida, United States"], ["calif", "California, United States"], ["tex", "Texas, United States"],
    ["new y", "New York City, United States", "New York, United States"], ["lond", "London, United Kingdom"], ["par", "Paraguay", "Paris, France"],
    ["punj", "Punjab, India", "Punjab, Pakistan"], ["scot", "Scotland, United Kingdom"]] as const) {
    expect((await search(typed)).slice(0, answers.length).map(place => place.name), typed).toEqual(answers);
  }
});

test("a word or a name without one meaning is listed, and Enter searches the headlines", async () => {
  // Victoria is a queen, two cities and a state.
  for (const [typed, ...listed] of [["Victoria", "Victoria, Canada", "Victoria, Australia"],
    ["Central"], ["Western"], ["Eastern"], ["capital"], ["delta"], ["unity"], ["orange"], ["reading"], ["war"], ["oil"], ["election"], ["lot"], ["bay"]] as const) {
    const found = await search(typed);
    expect(found.filter(place => place.exact), typed).toEqual([]);
    expect(found.map(place => place.name), typed).toEqual(expect.arrayContaining([...listed]));
  }
});

/** Everyday words, names of people and directions that are also some state's name in some language. A review
 * marked the first group by hand in one day's headlines, and the second came from a week of them. */
const goesNowhere: readonly string[] = [
  "jewish", "diana", "karen", "zealand", "north west", "north east", "south east", "south-east", "balkan", "bale", "lola", "mara", "herrera", "vargas", "césar", "во", "од", "гур",
  "сила", "пара", "ваш", "кювет", "диана", "nacional", "norte", "lugar", "queda", "cortes", "litoral", "siga", "marcas", "portuguesa", "liberdade", "pescadores", "hermanas", "montaña",
  "madera", "mayo", "noroeste", "sudeste", "balé", "volta", "tigre", "marché", "les marchés", "l'amour", "la capitale", "du sud", "metà", "somma", "sensi", "federale", "mila", "sind",
  "jüdische", "vår", "norra", "karas", "kara", "meci", "mâine", "artă", "albă", "vár", "fehér", "μετά", "μόνο", "παρά", "tengah", "selatan", "utara", "barat", "saja", "bóng", "món",
  "diễn biến", "جنوب", "شمال", "مركز", "الداخلية", "أين", "أن", "اور", "والے", "سامنے", "شمالی", "عمران", "دو", "این", "آن", "दक्षिण", "उत्तर", "मिला", "वार", "पारा", "두", "주", "경기",

  "kaja", "duarte", "falcon", "atlantic", "atlántico", "mar rojo", "la montaña", "la estrella", "beca", "gracias a dios", "bahía", "campanie", "bâle", "gäller", "gård", "kép",
  "ceară", "montană", "מרכז", "אסון", "טוב", "кампания", "мета", "айти", "сум", "πάρα", "βόλτα", "الاستقلال", "الجزيرة", "صباح", "أمازون", "独立", "獨立", "亚马逊", "中央", "北部", "西部", "メタ", "モノ",
  "チョコ", "우리", "메타", "북부", "আইন", "উত্তর", "sur", "sud", "du nord-est", "est", "oeste", "zentral", "północ", "észak", "kuzey", "barat daya", "phía bắc", "север", "північ", "βόρεια", "צפון",
  "पश्चिम", "the north", "north-west", "capitale",

  "marche", "acre", "môn", "zelanda", "vašington", "judische", "اين", "تو", "Μπαλκάν", "中南", "东方", "東方", "восток", "déli",
];

test("an everyday word, a first name or a direction alone takes nobody anywhere", async () => {
  const wrong: string[] = [];
  for (const typed of goesNowhere) {
    const place = enterGoesTo(await search(typed));
    if (place) wrong.push(typed + " > " + place.name);
  }
  expect(wrong).toEqual([]);
}, 30_000);

test("Enter does not wait for the towns only where they cannot change its answer", async () => {
  const wrong: string[] = [];
  let early = 0;
  for (const typed of [...goesTo.map(([typed]) => typed), ...goesNowhere]) {
    const place = enterGoesTo(searchPlaces(typed, await placeNames(typed), null, regions));
    if (!place || place.radiusKm) continue;
    early++;
    const [first] = await search(typed);
    if (!first?.exact || distanceKm(first.longitude, first.latitude, place.longitude, place.latitude) > 1) wrong.push(typed);
  }
  expect(wrong).toEqual([]);
  expect(early).toBeGreaterThan(30);
}, 30_000);

test("a ring fits the state", async () => {
  for (const [typed, inside, smallest, largest] of [
    ["Florida", [[-80.19,25.76],[-87.22,30.42],[-81.66,30.33],[-81.78,24.56]], 300, 500],
    ["Texas", [[-106.49,31.76],[-97.5,25.9],[-101.83,35.22],[-93.74,30.09]], 550, 750],
    ["Bavaria", [[11.58,48.14],[10.9,49.9],[13.43,48.57]], 150, 250], ["Kent", [[1.31,51.13],[0.52,51.27]], 40, 80],
    ["Crimea", [[33.52,44.6],[36.47,45.36]], 100, 200]] as const) {
    const [state] = await search(typed);
    if (!state?.radiusKm) throw new Error(typed + " has no ring");
    expect(state.radiusKm, typed).toBeGreaterThanOrEqual(smallest);
    expect(state.radiusKm, typed).toBeLessThanOrEqual(largest);
    for (const [longitude, latitude] of inside) {
      expect(distanceKm(state.longitude, state.latitude, longitude, latitude), typed).toBeLessThan(state.radiusKm);
    }
  }
  // A city keeps the ring that every city has.
  expect((await search("London"))[0]?.radiusKm).toBeUndefined();
});

test("a state with one letter missing, extra or swapped is offered", () => {
  for (const [typed, name] of [["Flordia", "Florida, United States"], ["Californa", "California, United States"], ["Pensylvania", "Pennsylvania, United States"],
    ["Berln", "Berlin, Germany"]] as const) expect(nearestPlace(typed, regions)?.name, typed).toBe(name);
  // A changed letter is often another name.
  for (const word of ["Alberto", "Albert", "tariffs", "Hubei", "crime", "marine", "northwest"]) expect(nearestPlace(word, regions), word).toBeNull();
});
