import { isDisputed } from "./disputed";
import index from "./place-index.json";

/** A country stands at its capital. A state has the ring that fits it, and a code that a link can carry;
 * everything else has the usual ring. */
export interface Place { name: string; latitude: number; longitude: number; isCountry?: true; radiusKm?: number; code?: string }
type City = readonly [city: string, country: string, lon: number, lat: number, zone: string, capital: number, area: string | undefined];
const areas: Readonly<Record<string, string>> = index.areas;
const regions = index.regions as [country:string, zone:string][];
const origins = new Map<number, readonly [number, number]>();
const cities: City[] = index.name.map((name, i) => {
  const region = index.region[i], longitude = index.longitude[i], latitude = index.latitude[i], capital = index.capital[i];
  const location = region === undefined ? undefined : regions[region];
  if (region === undefined || !location || longitude === undefined || latitude === undefined || capital === undefined) {
    throw new Error("Incomplete city in the place catalogue");
  }
  const origin = origins.get(region);
  if (!origin) origins.set(region, [Math.floor(longitude / 1000) * 1000, Math.floor(latitude / 1000) * 1000]);
  const lon = longitude + (origin?.[0] ?? 0);
  const lat = latitude + (origin?.[1] ?? 0);
  return [name, location[0], lon / 1000, lat / 1000, location[1], capital, areas[i]];
});
export const countryCodes: Readonly<Record<string, string>> = index.countries;
/** Other spellings: one row per city in index order, joined by a bar, and a list per country. The
 * rows of the towns, and those of the states, are in files of their own. */
export interface PlaceNames { cities: readonly string[]; countries: ReadonlyMap<string, readonly string[]>; towns?: readonly string[]; regions?: readonly string[] }
export interface PlaceHit extends Place {
  /** What was typed is a whole name of this place, so Enter goes there. */
  exact: boolean;
}

// Small places whose whole name is an everyday English word or a first name. Someone who types one
// usually means the word, so the place is listed but Enter searches the headlines.
const everyday = new Set(["brandon", "david", "douglas", "eureka", "george", "helena", "karma", "katherine", "leticia",
  "male", "mary", "nancy", "natal", "orange", "pierre", "regina", "resolute", "trinidad", "troll", "victoria",
  "cork", "flint", "ganja", "hue", "luck", "mobile", "nice", "providence", "split", "tamale", "tyre", "van"]);

// Real places that are not among these cities and are one letter from one, and words such as "media",
// "crime" and "marine". Nobody mistyped them.
const elsewhere = new Set(["albert", "armadale", "badung", "bandon", "castres", "changdu", "charlestown", "chiang rai", "chitra",
  "constantia", "crime", "florid", "frankfort", "georgina", "guigang", "hainan", "huadian", "icheon", "indre", "katanga", "khanpur", "malabon", "media", "marine", "mendota", "milwaukie",
  "monterey", "montpelier", "mulanje", "nagaon", "nangang", "nanping", "northwest", "palamu", "palanga", "petrolia", "rayleigh", "samaria",
  "stawley", "taian", "whitehouse", "yunlin", "yunyang", "yuyang", "zhangjiang"]);

// The list marks no capital for these. The usual ring around Ramallah holds the West Bank and Gaza.
const seats: ReadonlyMap<string, string> = new Map([["Falkland Islands", "Stanley"], ["French Polynesia", "Papeete"],
  ["Greenland", "Nuuk"], ["Guam", "Hagåtña"], ["New Caledonia", "Noumea"], ["Palestine", "Ramallah"],
  ["Puerto Rico", "San Juan"], ["South Sudan", "Juba"], ["Western Sahara", "Laayoune"]]);

// Persian and Urdu keyboards have their own kaf, yeh and heh.
const letters: Readonly<Record<string, string>> = {ł:"l", ø:"o", đ:"d", ı:"i", ß:"ss", æ:"ae", œ:"oe",
  ک:"ك", ی:"ي", ى:"ي", ہ:"ه",
  // Taiwan writes its own name in two ways.
  臺:"台"};
/** Compare names without accents, case or punctuation. Vowel signs of Indic scripts are letters and stay.
 * Hindi writes a nasal before its own consonant as a letter or as a dot: मुम्बई and मुंबई are one name. */
export const foldPlace = (text: string) => text.normalize("NFKD").replace(/[\p{sc=Zinh}\p{Mn}]/gu,
  mark => /[\p{sc=Deva}\p{sc=Beng}\p{sc=Thai}]/u.test(mark) || mark === "\u3099" || mark === "\u309a" ? mark : "")
  .toLowerCase().replace(/ङ्(?=[क-घ])|ञ्(?=[च-झ])|ण्(?=[ट-ढ])|न्(?=[त-ध])|म्(?=[प-भ])/gu, "ं")
  .replace(/[łøđıßæœکیىہ臺]/gu, letter => letters[letter] ?? letter)
  .replace(/['’‘ʼʻ`.]/gu, "").replace(/[\s,()-]+/gu, " ").trim();
const fold = foldPlace;
/** The same for a whole list. One pass over a long text is many times faster than thousands of short
 * ones, and a slow phone has 20,000 names to fold when the towns arrive. No name has a semicolon. */
const foldAll = (list: readonly string[]) => list.length ? fold(list.join(";")).split(";").map(name => name.trim()) : [];
const short = (country: string) => country === "United States of America" ? "United States" : country;
function display([city, country, longitude, latitude, , , area]: City): Place {
  const shortCountry = isDisputed(city) ? city : short(country);
  return {name: !country || city === shortCountry ? city : city + ", " + (area ? area + ", " : "") + shortCountry, longitude, latitude};
}

const cityNames = foldAll(cities.map(([name]) => name)), cityCountries = foldAll(cities.map(([, country]) => country));
const cityKeys = cities.map((_, i) => ({name:cityNames[i] ?? "", country:cityCountries[i] ?? "", area:""}));

/** The towns of the search (gen-places.py). The cities above name every area that holds one of them. */
export interface TownFile {
  countries: readonly string[]; areas: readonly string[]; words: readonly string[]; cityAreas: readonly number[];
  name: readonly string[]; country: readonly number[]; area: readonly number[]; longitude: readonly number[]; latitude: readonly number[];
}
/** Every place the search knows: the cities in their own order, then the towns. */
export interface Towns { rows: readonly City[]; keys: readonly (typeof cityKeys)[number][]; words: ReadonlySet<string>; areas: readonly (string | undefined)[] }

export function readTowns(file: TownFile): Towns {
  const names = foldAll(file.name), countries = foldAll(file.countries), areas = foldAll(file.areas);
  const keys = [...cityKeys.map((key, i) => ({...key, area:areas[file.cityAreas[i] ?? -1] ?? ""})),
    ...names.map((name, i) => ({name, country:countries[file.country[i] ?? -1] ?? "", area:areas[file.area[i] ?? -1] ?? ""}))];
  const shared = new Map<string, string[]>();
  for (const {name, country} of keys) {
    const list = shared.get(name);
    if (list) list.push(country); else shared.set(name, [country]);
  }
  // A province is shown only where it tells two places apart. A city shares its name with another
  // place in its own country; a town, with any other place. "York, York" says nothing new.
  const province = (i: number, area: number | undefined) => {
    const key = keys[i], list = key && shared.get(key.name);
    if (!list || list.length < 2 || key.area === key.name) return undefined;
    return i >= cities.length || list.indexOf(key.country) !== list.lastIndexOf(key.country) ? file.areas[area ?? -1] : undefined;
  };
  const rows = [...cities.map((city, i): City => [city[0], city[1], city[2], city[3], city[4], city[5], province(i, file.cityAreas[i])]),
    ...file.name.map((name, i): City => {
      const country = file.countries[file.country[i] ?? -1], longitude = file.longitude[i], latitude = file.latitude[i];
      if (country === undefined || longitude === undefined || latitude === undefined) throw new Error("Incomplete town in the place catalogue");
      return [name, country, longitude / 1000, latitude / 1000, "", 0, province(cities.length + i, file.area[i])];
    })];
  return {rows, keys, words:new Set(file.words), areas:[...file.cityAreas, ...file.area].map(area => file.areas[area])};
}

/** States, provinces and the like (gen-regions.py), the best known first. `kind` is the word that
 * tells one from a city of the same name: "Kharkiv Oblast". */
export interface RegionFile {
  countries: readonly string[]; words: readonly string[];
  /** "North", "norte" and "شمال": whoever types only these means no place. */
  directions: readonly string[];
  major: number; known: number; name: readonly string[]; kind: readonly string[];
  /** A name of several places, and the one that people mean by it. */
  meant: Readonly<Record<string, number>>;
  code: readonly string[];
  country: readonly number[]; longitude: readonly number[]; latitude: readonly number[]; radius: readonly number[];
}
/** `sharesName`: a town of its name lies in it, and people who type the name mean the town. */
interface Region { place: Place & {radiusKm: number; code: string}; sharesName: boolean; country: string; names: readonly string[]; countryKey: string }
export interface Regions { rows: readonly Region[]; major: number; known: number; words: ReadonlySet<string>; directions: ReadonlySet<string>; meant: ReadonlyMap<string, number>; labels: ReadonlySet<string> }

export function readRegions(file: RegionFile): Regions {
  const names = foldAll(file.name), kinds = foldAll(file.kind), countries = foldAll(file.countries);
  const rows = file.name.map((name, i): Region => {
    const at = file.country[i] ?? -1, country = file.countries[at] ?? "", kind = file.kind[i], key = names[i];
    const longitude = file.longitude[i], latitude = file.latitude[i], radiusKm = file.radius[i], code = file.code[i];
    if (!key || longitude === undefined || latitude === undefined || radiusKm === undefined || !code) throw new Error("Incomplete region in the place catalogue");
    return {place: {name: name + (kind ? " " + kind : "") + (country && ", " + short(country)), longitude: longitude / 100, latitude: latitude / 100, radiusKm, code},
      sharesName: !!kind, country, names: kind ? [key, key + " " + (kinds[i] ?? "")] : [key], countryKey: countries[at] ?? ""};
  });
  return {rows, major: file.major, known: file.known, words: new Set(file.words), directions: new Set(file.directions.map(fold)), meant: new Map(Object.entries(file.meant)), labels: new Set(rows.map(({place}) => place.name))};
}

const spellings = new WeakMap<object, string[][]>();
function foldedRows(rows: readonly string[]): string[][] {
  let folded = spellings.get(rows);
  if (!folded) {
    folded = foldAll(rows).map(row => row ? row.split("|").map(name => name.trim()) : []);
    spellings.set(rows, folded);
  }
  return folded;
}
/** Fold the spellings when they arrive, so that the next key does not wait for it. */
export function prepareNames(names: PlaceNames): PlaceNames {
  foldedRows(names.cities);
  if (names.towns) foldedRows(names.towns);
  if (names.regions) foldedRows(names.regions);
  return names;
}
const countrySpellings = new WeakMap<PlaceNames["countries"], Map<string, string[]>>();
function foldedCountries(countries: PlaceNames["countries"]) {
  let folded = countrySpellings.get(countries);
  if (!folded) {
    folded = new Map([...countries].map(([country, list]) => [country, list.map(fold)]));
    countrySpellings.set(countries, folded);
  }
  return folded;
}

/** The cities that come before every state when only the start of a name is typed: "par" is Paris. */
const LARGEST = 300;
/** Places whose name, in any known spelling, starts with the text or has a word that does.
 * The middle of a word is no match: "ai" is not Taiwan. Of equal matches a city comes before a
 * state, "New York" for one, and a well-known state before a town: Florida, not the one in Uruguay. */
export function searchPlaces(input: string, names?: PlaceNames | null, towns?: Towns | null, regions?: Regions | null): PlaceHit[] {
  const term = fold(input);
  if (!term) return [];
  // As typed: "luck" is a word and "Łuck" is a city. "Cómo" is a word with its accent, and listed so.
  const typed = input.trim().normalize("NFC").toLowerCase();
  const isWord = everyday.has(typed), isTownWord = isWord || !!towns?.words.has(typed);
  const citySpellings = names && foldedRows(names.cities), townSpellings = names?.towns && foldedRows(names.towns);
  const countryNames = names && foldedCountries(names.countries);
  // One rule: how much of the name was typed, then whether the row shows the name that was typed, then
  // what is better known. 0 country, 1 city, 2 well-known state, 3 smaller city (only the start was
  // typed), 4 town, 5 state, 6 town whose name is a word, 7 lesser state.
  const found: {place: PlaceHit; rank: number}[] = [];
  const order = (match: number, other: boolean, kind: number) => match * 100 + (match && other ? 10 : 0) + kind;
  const countries = new Set<string>();
  // 0 a whole name, 1 the start of a name, 2 the start of a later word.
  const rankOf = (keys: readonly string[]) => keys.includes(term) ? 0
    : keys.some(key => key.startsWith(term)) ? 1 : keys.some(key => key.includes(" " + term)) ? 2 : null;
  const keys = towns?.keys ?? cityKeys;
  // A town says its state when the state next to it in the list would read the same: Virginia, Minnesota.
  const show = (city: City, i: number): Place => {
    const place = display(city), area = towns?.areas[i];
    return area && regions?.labels.has(place.name) ? display([city[0], city[1], city[2], city[3], city[4], city[5], area]) : place;
  };
  (towns?.rows ?? cities).forEach((city, i) => {
    const [, country, longitude, latitude, , capital] = city;
    const key = keys[i];
    if (!key) return;
    const isTown = i >= cities.length;
    if ((capital || seats.get(country) === city[0]) && !countries.has(country)) {
      const rank = rankOf([key.country, ...countryNames?.get(country) ?? []]);
      if (rank !== null) {
        // Like a city below, a country listed for a spelling the row does not show comes later.
        found.push({place: {name: country, longitude, latitude, isCountry: true, exact: rank === 0}, rank: order(rank, rankOf([key.country]) === null, rank ? 0 : 1)});
        countries.add(country);
      }
    }
    const known = [key.name, ...(isTown ? townSpellings?.[i - cities.length] : citySpellings?.[i]) ?? []];
    const rank = rankOf(known);
    // "Paris, France", "London UK" and "Paris, Texas" name the country or the province as well.
    const qualified = rank !== 0 && known.some(name => {
      if (!term.startsWith(name + " ")) return false;
      const rest = term.slice(name.length + 1), inCountry = (text: string) => text === key.country || !!countryNames?.get(country)?.includes(text);
      return inCountry(rest) || (key.area !== "" && (rest === key.area || (rest.startsWith(key.area + " ") && inCountry(rest.slice(key.area.length + 1)))));
    });
    if (qualified) found.push({place: {...show(city, i), exact: true}, rank: order(0, false, isTown ? 4 : 1)});
    else if (rank !== null) {
      // The list shows the English name, so a place that begins like another spelling follows those that begin like it.
      found.push({place: {...show(city, i), exact: rank === 0 && !(isTown ? isTownWord : isWord)}, rank: order(rank, rankOf([key.name]) === null, isTown ? isTownWord ? 6 : 4 : rank && i >= LARGEST ? 3 : 1)});
    }
    else if (rankOf([key.country]) !== null || (term.includes(" ") &&
      ((key.name + " " + key.country).startsWith(term) || (key.area !== "" && (key.name + " " + key.area + " " + key.country).startsWith(term))))) {
      found.push({place: {...show(city, i), exact: false}, rank: order(3, false, isTown ? 4 : 1)});
    }
  });
  const regionSpellings = regions && names?.regions && foldedRows(names.regions);
  regions?.rows.forEach(({place, sharesName, country, names: own, countryKey}, i) => {
    const known = [...own, ...regionSpellings?.[i] ?? []], rank = rankOf(known), isKnown = i < regions.known;
    const inCountry = (text: string) => text === countryKey || !!countryNames?.get(country)?.includes(text);
    // The best-known states come before a town of the same name, the next ones only before a town that
    // is hardly meant (Cornwall in Canada), and all others after it. An English name comes first.
    const isMajor = i < regions.major, isMeant = regions.meant.get(term) === i;
    const kind = sharesName || !isKnown ? 7 : isMajor ? 2 : 5;
    if (rank !== 0 && known.some(name => term.startsWith(name + " ") && inCountry(term.slice(name.length + 1)))) {
      found.push({place: {...place, exact: true}, rank: order(0, false, kind)});
    } else if (isMeant) {
      found.push({place: {...place, exact: true}, rank: -1});
    } else if (rank !== null) {
      const isRegionWord = regions.words.has(typed);
      found.push({place: {...place, exact: rank === 0 && !isWord && !isRegionWord && !(sharesName && isTownWord)}, rank: order(rank === 0 && !isKnown && isRegionWord ? 1 : rank, rankOf(own) === null, kind)});
    } else if (term.includes(" ") && own.some(name => (name + " " + countryKey).startsWith(term))) {
      found.push({place: {...place, exact: false}, rank: order(2, true, kind)});
    }
  });
  const isDirection = !!regions && (regions.directions.has(term) || term.split(" ").every(word => regions.directions.has(word)));
  return found.sort((a,b) => a.rank-b.rank).slice(0,8).map(({place}) => isDirection && !place.isCountry ? {...place, exact:false} : place);
}

/** Where Enter goes: the first place, if the text is a whole name of it. Null means the headlines. The box
 * says so with the same answer. */
export function enterGoesTo(places: readonly PlaceHit[]): PlaceHit | null {
  return places[0]?.exact ? places[0] : null;
}

/** The state that a shared link names. The link carries only the code; the name comes from our own list. */
export function regionByCode(code: string, regions: Regions): Region["place"] | null {
  return regions.rows.find(({place}) => place.code === code)?.place ?? null;
}

/** One letter wrong, missing, extra, or swapped with the next. */
function oneSlip(typed: string, name: string): boolean {
  if (typed === name || Math.abs(typed.length - name.length) > 1) return false;
  const shorter = Math.min(typed.length, name.length);
  let start = 0, end = 0;
  while (start < shorter && typed[start] === name[start]) start++;
  while (end < shorter - start && typed.at(-1 - end) === name.at(-1 - end)) end++;
  const left = typed.slice(start, typed.length - end), right = name.slice(start, name.length - end);
  // Two real names often differ in one letter (Hubei and Hubli), so a changed letter needs a longer word.
  if (left.length === 1 && right.length === 1) return typed.length >= 7;
  return left.length + right.length === 1 || (left.length === 2 && left === [...right].reverse().join(""));
}

/** The largest place whose English name is one slip away, for a search that found none. A wrong place is
 * worse than none, so the first letter has to agree, short words get no answer, and names in other
 * languages do not count: "Cologne" is one letter from the French name of Poland. */
export function nearestPlace(input: string, regions?: Regions | null): Place | null {
  const term = fold(input);
  if (term.length < 5 || elsewhere.has(term)) return null;
  // Niger is one letter from a slur, and a guess must not answer that.
  const near = (key: string) => key !== "niger" && key[0] === term[0] && Math.max(key.length, term.length) >= 6 && oneSlip(term, key);
  for (const [i, city] of cities.entries()) {
    const key = cityKeys[i];
    if (key && near(key.name)) return display(city);
    if (key && city[5] && near(key.country)) return {name:city[1], longitude:city[2], latitude:city[3], isCountry:true};
  }
  // With another letter it is often another name: Alberto is not Alberta.
  const letters = (text: string) => [...text].sort().join("");
  for (const {place, names: [key = ""]} of regions?.rows.slice(0, regions.major) ?? []) {
    if (near(key) && (key.length !== term.length || letters(key) === letters(term))) return place;
  }
  return null;
}

const oldZones: Readonly<Record<string, string>> = {
  "Asia/Calcutta": "Asia/Kolkata", "Europe/Kiev": "Europe/Kyiv", "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
};

/** Coarse, local-only hint. An IANA zone identifies a region rather than someone's precise location. */
export function zoneAnchor(zone: string, offsetLongitude: number): Pick<Place,"longitude" | "latitude"> {
  const canonical = oldZones[zone] ?? zone;
  const cityName = fold((canonical.split("/").at(-1) ?? "").replaceAll("_", " "));
  const candidates = cities.filter(city => (oldZones[city[4]] ?? city[4]) === canonical);
  const best = candidates.find(city => fold(city[0]) === cityName) ??
    cities.find(city => fold(city[0]) === cityName) ?? candidates[0];
  return best ? {longitude:best[2], latitude:best[3]} : {longitude:offsetLongitude, latitude:20};
}

const radians = Math.PI / 180;
const cityVectors = cities.map(([, , lon, lat]) => [Math.cos(lat*radians)*Math.cos(lon*radians),
  Math.cos(lat*radians)*Math.sin(lon*radians), Math.sin(lat*radians)] as const);

/** A place this close to a city goes by its name. */
export const NEARBY_KM = 28;
/** A smaller ring than this is around a town and not in a country. */
export const SMALL_RING_KM = 100;
/** A name for the ring has to lie in it. */
export const reachOf = (radiusKm: number) => Math.min(radiusKm, NEARBY_KM);
/** Only name a city when a settled point is actually near its published coordinates.
 * Small coastal cities can disappear from the low-zoom polygon tiles. */
export function nearbyCity(longitude: number, latitude: number, radiusKm = NEARBY_KM): (Place & {city: string; country: string}) | null {
  const x = Math.cos(latitude*radians)*Math.cos(longitude*radians);
  const y = Math.cos(latitude*radians)*Math.sin(longitude*radians), z = Math.sin(latitude*radians);
  let best = Math.cos(radiusKm / 6371);
  let winner: City | undefined;
  cityVectors.forEach(([cx,cy,cz], index) => {
    const dot = cx*x + cy*y + cz*z;
    if (dot > best) { best = dot; winner = cities[index]; }
  });
  return winner ? {...display(winner), city:winner[0], country:winner[1]} : null;
}

/** The same among the towns that only the search knew. They name a small ring that holds no city. */
export function nearbyTown({rows}: Towns, longitude: number, latitude: number, radiusKm: number): ReturnType<typeof nearbyCity> {
  let best = radiusKm, winner: City | undefined;
  for (const town of rows.slice(cities.length)) {
    if (Math.abs(town[3] - latitude) > 1) continue;
    const km = distanceKm(longitude, latitude, town[2], town[3]);
    if (km < best) { best = km; winner = town; }
  }
  return winner ? {...display(winner), city:winner[0], country:winner[1]} : null;
}

/** How to say where something is, by the nearest city this site knows and the distance to it. */
export function nearestCity(longitude: number, latitude: number): Place & {city: string; country: string; km: number} {
  const city = nearbyCity(longitude, latitude, Math.PI * 6371);
  if (!city) throw new Error("The place catalogue is empty");
  return {...city, km: distanceKm(longitude, latitude, city.longitude, city.latitude)};
}
export function distanceKm(lonA: number, latA: number, lonB: number, latB: number): number {
  const h = Math.sin((latA - latB) * radians / 2) ** 2 +
    Math.cos(latA * radians) * Math.cos(latB * radians) * Math.sin((lonA - lonB) * radians / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h)));
}
/** The way from the second place to the first, in eighths of a turn from north. */
export function eighthFrom(longitude: number, latitude: number, lon: number, lat: number): number {
  const turn = (longitude - lon) * radians;
  const angle = Math.atan2(Math.sin(turn) * Math.cos(latitude * radians),
    Math.cos(lat * radians) * Math.sin(latitude * radians) - Math.sin(lat * radians) * Math.cos(latitude * radians) * Math.cos(turn));
  return (Math.round(angle / (Math.PI / 4)) + 8) % 8;
}
/** Farther than this from every city it knows, a place is described by its distance. */
export const NEAR_KM = 100;
