import {LANGS} from "./lang";
import {readerStrings} from "./reader-strings";

const reportedScripts = new Map(LANGS.map(({tag,script}) => [tag, script]));
const patterns = new Map<string, RegExp>();
const extraScripts: Record<string,string> = {
  Jpan: "[\\p{sc=Hani}\\p{sc=Hira}\\p{sc=Kana}]",
  Kore: "[\\p{sc=Hani}\\p{sc=Hang}]",
};
function pattern(script: string) {
  let re = patterns.get(script);
  if (!re) {
    re = new RegExp(extraScripts[script] ?? `\\p{sc=${script}}`, "gu");
    patterns.set(script,re);
  }
  return re;
}
const possibleScripts = [...new Set(reportedScripts.values())].filter(script => !(script in extraScripts));
possibleScripts.push("Hira", "Kana", "Hang");
// Languages that publishers also write in a second script. That script is no contradiction:
// Serbian is printed in Latin as often as in Cyrillic, and Pakistani Punjabi in Arabic script.
const alsoWritten: Readonly<Record<string, readonly string[]>> = {
  sr: ["Latn"], bs: ["Cyrl"], kk: ["Latn", "Arab"], az: ["Cyrl", "Arab"], pa: ["Arab"], ms: ["Arab"], mn: ["Mong"],
};
let scriptNames: Intl.DisplayNames | undefined;

/** Correct a strong contradiction in the displayed title. Script alone cannot identify
 * a language: Arabic and Persian, for example, use the same writing system. */
export function headlineLanguage(title: string, reported: string): string {
  const expected = reportedScripts.get(reported);
  if (!expected) return reported;
  const words = title.split(/[|｜]/u, 1)[0] ?? title;
  // Most originals and every ASCII English headline take the inexpensive path.
  if (expected === "Latn" && !/[\u0250-\u{10ffff}]/u.test(words)) return reported;
  const letters = words.match(/\p{L}/gu)?.join("") ?? "";
  const count = [...letters].length;
  if (count < 4) return reported;
  for (const script of [expected, ...alsoWritten[reported] ?? []]) {
    if ((letters.match(pattern(script))?.length ?? 0) > count / 5) return reported;
  }
  for (const script of possibleScripts) {
    if ((letters.match(pattern(script))?.length ?? 0) >= count * .8) return "und-" + script;
  }
  // Kana and Han often occur together, with neither one dominant.
  if (/[\p{sc=Hira}\p{sc=Kana}]/u.test(letters) &&
      (letters.match(pattern("Jpan"))?.length ?? 0) >= count * .8) return "und-Jpan";
  return reported;
}

export function headlineLanguageLabel(tag: string) {
  if (!tag.startsWith("und-")) return tag;
  // Any reader sees that the letters are Latin. That the language is open is the news.
  if (tag === "und-Latn") return readerStrings.unconfirmed;
  scriptNames ??= new Intl.DisplayNames(["en"], {type:"script"});
  return scriptNames.of(tag.slice(4)) + " script";
}
