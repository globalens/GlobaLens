// Other spellings of the places in the offline index: 東京, Kiev, Deutschland. City spellings come in
// one small file for each script (gen-places.py), read when someone first types in that script.
// Country names come from the browser, which already knows them in every language.
// The towns, the states and their spellings are in files of their own, so that a city is found without
// waiting for them.
import {countryCodes, foldPlace, nearbyCity, nearbyTown, prepareNames, reachOf, readRegions, readTowns, SMALL_RING_KM, type PlaceNames, type RegionFile, type Regions, type TownFile, type Towns} from "../globe/places";

interface Script { letters: RegExp; file?: string; languages: string }
const scripts: readonly Script[] = [
  {file:"latin", letters:/\p{sc=Latn}/u, languages:"en de es fr pt it nl pl sv da nb fi tr vi id hu cs ro hr"},
  {file:"cyrillic", letters:/\p{sc=Cyrl}/u, languages:"ru uk bg sr mk kk mn"},
  {file:"arabic", letters:/\p{sc=Arab}/u, languages:"ar fa ur"},
  {file:"han", letters:/[\p{sc=Hani}\p{sc=Kana}\p{sc=Hira}]/u, languages:"ja zh-Hans zh-Hant"},
  {file:"hangul", letters:/\p{sc=Hang}/u, languages:"ko"},
  {file:"devanagari", letters:/\p{sc=Deva}/u, languages:"hi mr ne"},
  {file:"bengali", letters:/\p{sc=Beng}/u, languages:"bn as"},
  {file:"greek", letters:/\p{sc=Grek}/u, languages:"el"},
  {file:"hebrew", letters:/\p{sc=Hebr}/u, languages:"he"},
  {letters:/\p{L}/u, languages:"th ta te kn ml gu pa am hy ka si my km lo"},
];
// Names people use that are not a country's formal name in any language.
const everyday: Readonly<Record<string, readonly string[]>> = {
  US:["USA", "U.S.", "America"], GB:["UK", "U.K.", "Britain", "Great Britain"], AE:["UAE"],
  NL:["Holland"], MM:["Burma"], CZ:["Czech Republic"], CD:["DRC", "DR Congo"], HK:["Hong Kong"], KR:["Korea"], BA:["Bosnia"],
  PS:["Palästina", "Palestina", "Filistin", "Palestyna", "Палестина", "فلسطين", "فلسطین", "パレスチナ", "巴勒斯坦", "팔레스타인", "फ़िलिस्तीन", "फिलिस्तीन", "ফিলিস্তিন", "Παλαιστίνη", "פלסטין"],
};
// Foreign country names that are everyday English words: Granada in French, Sweden in French, and so on.
const words = new Set(["grenade", "suede", "chili", "island", "swiss", "chine", "inde"]);

/** Read once and kept. A failed read is tried again next time. */
function once<Key, Value>(read: (key: Key) => Promise<Value>) {
  const loaded = new Map<Key, Promise<Value>>();
  return (key: Key) => {
    let value = loaded.get(key);
    if (!value) {
      value = read(key);
      loaded.set(key, value);
      value.catch(() => loaded.delete(key));
    }
    return value;
  };
}

async function json(file: string): Promise<unknown> {
  const response = await fetch("/place-names/" + file + ".json", {credentials:"omit", redirect:"error"});
  if (!response.ok) throw new Error("Place names could not load");
  return response.json();
}

async function rows(file: string): Promise<string[]> {
  const list = await json(file);
  if (!Array.isArray(list) || !list.every(row => typeof row === "string")) throw new Error("Unexpected place names");
  return list;
}

function countries({languages, file}: Script): PlaceNames["countries"] {
  const names = new Map<string,string[]>();
  for (const language of languages.split(" ")) {
    const known = new Intl.DisplayNames([language], {type:"region", fallback:"none"});
    for (const [country, code] of Object.entries(countryCodes)) {
      const name = code && known.of(code);
      if (!name || words.has(foldPlace(name)) || (file === "latin" && foldPlace(name).length < 4)) continue;
      const list = names.get(country) ?? [];
      if (!list.length) list.push(...everyday[code] ?? []);
      if (!list.includes(name)) list.push(name);
      names.set(country, list);
    }
  }
  return names;
}

const cityNames = once(async (script: Script): Promise<PlaceNames> =>
  prepareNames({cities:script.file ? await rows(script.file) : [], countries:countries(script)}));
const allNames = once(async (script: Script): Promise<PlaceNames> => {
  const more = (kind: string) => script.file ? rows(kind + script.file) : [];
  const [known, towns, regions] = await Promise.all([cityNames(script), more("towns-"), more("regions-")]);
  return prepareNames({...known, towns, regions});
});
const towns = once(async (file: string) => readTowns(await json(file) as TownFile));
const regions = once(async (file: string) => readRegions(await json(file) as RegionFile));
const scriptOf = (text: string) => scripts.find(({letters}) => letters.test(text));

/** The other spellings of the cities and countries, for the script this text is written in. */
export function placeNames(text: string): Promise<PlaceNames> | null {
  const script = scriptOf(text);
  return script ? cityNames(script) : null;
}

/** The same, with the spellings of the towns and the states. */
export function allPlaceNames(text: string): Promise<PlaceNames> | null {
  const script = scriptOf(text);
  return script ? allNames(script) : null;
}

/** The towns themselves. The search box asks for them when it opens. */
export const placeTowns = (): Promise<Towns> => towns("towns");
/** The states and provinces, read at the same time. */
export const placeRegions = (): Promise<Regions> => regions("regions");

/** Nobody waits longer than this for a heading or for a list. */
const PATIENCE_MS = 3000;
/** The place that a ring is named after, and whose headlines lead its list: the nearest city in it, or,
 * in a small ring without one, the nearest town. A city goes first because more people know it. */
export async function placeInRing(longitude: number, latitude: number, radiusKm: number): Promise<ReturnType<typeof nearbyCity>> {
  const reach = reachOf(radiusKm), city = nearbyCity(longitude, latitude, reach);
  if (city || radiusKm >= SMALL_RING_KM) return city;
  const known = await Promise.race([placeTowns().catch(() => null), new Promise<null>(done => setTimeout(done, PATIENCE_MS, null))]);
  return known && nearbyTown(known, longitude, latitude, reach);
}
