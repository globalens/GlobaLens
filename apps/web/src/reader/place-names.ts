// Other spellings of the places in the offline index: 東京, Kiev, Deutschland. City spellings come in
// one small file for each script (gen-places.py), read when someone first types in that script.
// Country names come from the browser, which already knows them in every language.
import {countryCodes, foldPlace, type PlaceNames} from "../globe/places";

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
  US:["USA", "U.S.", "America"], GB:["UK", "U.K.", "Britain", "Great Britain", "England"], AE:["UAE"],
  NL:["Holland"], MM:["Burma"], CZ:["Czech Republic"], CD:["DRC", "DR Congo"], HK:["Hong Kong"], KR:["Korea"],
};
// Foreign country names that are everyday English words: Granada in French, Sweden in French, and so on.
const words = new Set(["grenade", "suede", "chili", "island", "swiss", "chine", "inde"]);

const loaded = new Map<Script, Promise<PlaceNames>>();

function countries({languages, file}: Script): PlaceNames["countries"] {
  const names = new Map<string,string[]>();
  for (const language of languages.split(" ")) {
    const known = new Intl.DisplayNames([language], {type:"region", fallback:"none"});
    for (const [country, code] of Object.entries(countryCodes)) {
      const name = code && known.of(code);
      if (!name || words.has(foldPlace(name)) || (file === "latin" && foldPlace(name).length < 4)) continue;
      const list = names.get(country) ?? [];
      if (!list.length && file === "latin") list.push(...everyday[code] ?? []);
      if (!list.includes(name)) list.push(name);
      names.set(country, list);
    }
  }
  return names;
}

async function read(script: Script): Promise<PlaceNames> {
  const names = {cities:[] as string[], countries:countries(script)};
  if (!script.file) return names;
  const response = await fetch("/place-names/" + script.file + ".json", {credentials:"omit", redirect:"error"});
  if (!response.ok) throw new Error("Place names could not load");
  const cities: unknown = await response.json();
  if (!Array.isArray(cities) || !cities.every(row => typeof row === "string")) throw new Error("Unexpected place names");
  return {...names, cities};
}

/** The other spellings for the script this text is written in. A failed read is tried again next time. */
export function placeNames(text: string): Promise<PlaceNames> | null {
  const script = scripts.find(({letters}) => letters.test(text));
  if (!script) return null;
  let names = loaded.get(script);
  if (!names) {
    names = read(script);
    loaded.set(script, names);
    names.catch(() => loaded.delete(script));
  }
  return names;
}
