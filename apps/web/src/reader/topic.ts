export function cleanTopic(text: string): string {
  return Array.from(text.trim().replace(/\s+/gu, " ")).slice(0, 96).join("");
}

// One rule decides whether a headline has the words of a search: in the ring, in the list of a country
// and in the whole world's index, which apps/jobs/reader/search.py builds with the same patterns.
// tests/fixtures/search-words.json tests both. A change here is a change there, and a new index.

/* eslint-disable no-misleading-character-class -- the ranges name marks on purpose */
// These are written without spaces between words, or, as Korean, with "at" and "of" joined to the word.
// Han, kana and Hangul have thousands of letters, so two in a row say enough. Thai, Lao, Burmese and
// Khmer have few, so there it takes three.
const han = "\\u3005\\u3007\\u3041-\\u3096\\u3099-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{3ffff}" +
  "\\u1100-\\u115e\\u1161-\\u11ff\\ua960-\\ua97c\\uac00-\\ud7a3\\ud7b0-\\ud7fb";
const thai = "\\u0e01-\\u0e4e\\u0e81-\\u0ece\\u1000-\\u103f\\u1050-\\u109f\\u1780-\\u17d3";
const words = new RegExp(`[${han}]+|[${thai}]+|(?:(?![${han}${thai}])[\\p{L}\\p{M}\\p{N}])+`, "gu");
const isHan = new RegExp(`^[${han}]`, "u"), isThai = new RegExp(`^[${thai}]`, "u");
// "U.S.", "D.C." and "भा.ज.पा." are one word, written without the dots. The letters touch, and a word that
// follows directly is a name of its own: "A.I.Matics". Thai dates and the like, "พ.ย.", stay two letters,
// because writing without spaces would hold the joined ones inside other words.
const letter = `(?![${han}${thai}])\\p{L}\\p{M}*`;
const initials = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${letter}(?:\\.${letter})+(?!\\.?[\\p{L}\\p{M}\\p{N}])`, "gu");
/** How many letters in a row are looked up, or 0 for writing that has words. */
const reach = (word: string) => isHan.test(word) ? 2 : isThai.test(word) ? 3 : 0;
// Accents that writers leave out, or that capitals never carry, count nowhere: Greek accents, Hebrew and
// Arabic vowel signs, hamza.
const optional = new RegExp("[\\u0370-\\u03ff\\u1f00-\\u1fff\\u0590-\\u06ff\\u0300-\\u036f]+", "gu");
const latin = new RegExp("[a-z\\u00df-\\u024f\\u1e00-\\u1eff][\\u0300-\\u036f]*", "gu");
/* eslint-enable no-misleading-character-class */
const same: Readonly<Record<string, string>> = {ς:"σ", ё:"е", ک:"ك", ی:"ي", ى:"ي", ہ:"ه", ـ:""};
const letters: Readonly<Record<string, string>> = {ł:"l", ø:"o", đ:"d", ß:"ss", æ:"ae", œ:"oe", ð:"d", þ:"th"};

const unmarked = (text: string) => text.normalize("NFD").replace(/\p{Mn}/gu, "");
/** A word without the accents of its Latin letters. */
const bare = (word: string) => word.replace(latin, letter => {
  const plain = unmarked(letter);
  return letters[plain] ?? plain;
});

// These six are everyday words as well: "un homme", "who", the Italian "ai". Written in capitals or with
// dots they are the abbreviation, a word of its own that keeps its capitals here and in the index.
const abbreviations = new Set(["AI", "UN", "US", "IT", "WHO", "ICE"]);
/** Typed alone, these are the abbreviation in any case: a phone writes "Ai". */
const alone = new Set(["ai", "un", "us"]);

const lower = (word: string) => abbreviations.has(word) ? word : word.toLowerCase()
  // A mark after a Latin letter is that letter's own accent, and it is decided word by word.
  .replace(optional, found => /^\p{M}/u.test(found) && found.charCodeAt(0) < 0x370 ? found : unmarked(found))
  .replace(/[ςёکیىہـ]/gu, letter => same[letter] ?? letter);

/** The words of a text, in order. In a headline all in capitals they say nothing about an abbreviation. */
function split(text: string, isHeadline: boolean): string[] {
  const loud = isHeadline && !/[\p{Ll}\p{Lo}]/u.test(text.replace(/[ªº]/gu, ""));
  // Turkish writes "İklim" and "ılık", and elsewhere the same letters are I and i. All four are one letter here.
  const plain = text.replace(/İ|ı|[Ii]\u0307/gu, "i").normalize("NFKC");
  return ((loud ? plain.toLowerCase() : plain).replace(initials, found => {
    const word = found.replaceAll(".", ""), capitals = word.toUpperCase();
    return abbreviations.has(capitals) ? capitals : word;
  }).match(words) ?? []).map(lower).filter(Boolean);
}

const runs = (word: string, length: number) => {
  const characters = Array.from(word);
  return characters.slice(length - 1).map((_, i) => characters.slice(i, i + length).join(""));
};
/** A letter or two say nothing alone. Beside another such word they are "9/11", "1-1" and "AT&T". */
const isShort = (word: string | undefined) => !!word && !reach(word) && Array.from(word).length <= 2;
/** The words of a search as they were typed, each in its parts: "covid-19 test" has two and one. */
function typedWords(topic: string) {
  const typed = cleanTopic(topic).split(" ").map(word => split(word, false)).filter(parts => parts.length);
  const [only, ...others] = typed.flat();
  return only && !others.length && alone.has(only) ? [[only.toUpperCase()]] : typed;
}

/** The entries of the index that a headline needs, in any order (headline_words in apps/jobs/reader/search.py). */
export function searchWords(topic: string): string[] {
  return [...new Set(typedWords(topic).flatMap(parts => parts.flatMap((word, i) => {
    const most = reach(word);
    if (most) return runs(word, Math.min(most, Array.from(word).length));
    if (!isShort(word)) return [word];
    const next = parts[i + 1];
    return next && isShort(next) ? [(word + " " + next).toLowerCase()] : isShort(parts[i - 1]) ? [] : [word];
  })))];
}

/** Whether the parts of one typed word stand side by side. Writing without spaces has no word to end at. */
function standsIn(headline: readonly string[], parts: readonly string[]) {
  const last = parts.length - 1;
  return headline.some((_, at) => parts.every((part, i) => {
    const word = headline[at + i];
    if (word === undefined) return false;
    // "who" finds "WHO" too, but not the other way round.
    const plain = word.toLowerCase();
    if (!reach(part)) return word === part || plain === part || bare(plain) === part;
    return i ? i < last ? word === part : word.startsWith(part) : last ? word.endsWith(part) : word.includes(part);
  }));
}

/** All typed words must occur in the original or in an English gloss. */
export function topicMatcher(topic: string): (title: string, ...glosses: (string | undefined)[]) => boolean {
  if (!cleanTopic(topic)) return () => true;
  const typed = typedWords(topic);
  return (...lines) => {
    const headline = lines.map(line => split(line ?? "", true));
    // Signs alone, such as "!!!", are no word.
    return typed.length > 0 && typed.every(parts => headline.some(words => standsIn(words, parts)));
  };
}
