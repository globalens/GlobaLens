export function cleanTopic(text: string): string {
  return Array.from(text.trim().replace(/\s+/gu, " ")).slice(0, 96).join("");
}

// One rule decides whether a headline has the words of a search: in the ring, in the list of a country
// and in the whole world's index, which apps/jobs/reader/search.py builds with the same patterns.
// tests/fixtures/search-words.json tests both. A change here is a change there, and a new index.

/* eslint-disable no-misleading-character-class -- the ranges name marks on purpose */
// These are written without spaces between words. Han and kana have thousands of letters, so two in a
// row say enough. Thai, Lao, Burmese and Khmer have few, so there it takes three.
const han = "\\u3005\\u3007\\u3041-\\u3096\\u3099-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{3ffff}";
const thai = "\\u0e01-\\u0e4e\\u0e81-\\u0ece\\u1000-\\u103f\\u1050-\\u109f\\u1780-\\u17d3";
const words = new RegExp(`[${han}]+|[${thai}]+|(?:(?![${han}${thai}])[\\p{L}\\p{M}\\p{N}])+`, "gu");
const isHan = new RegExp(`^[${han}]`, "u"), isThai = new RegExp(`^[${thai}]`, "u");
/** How many letters in a row are looked up, or 0 for writing that has words. */
const reach = (word: string) => isHan.test(word) ? 2 : isThai.test(word) ? 3 : 0;
// Accents that writers leave out, or that capitals never carry, count nowhere: Greek accents, Hebrew and
// Arabic vowel signs, hamza.
const optional = new RegExp("[\\u0370-\\u03ff\\u1f00-\\u1fff\\u0590-\\u06ff\\u0300-\\u036f]+", "gu");
const latin = new RegExp("[a-z\\u00df-\\u024f\\u1e00-\\u1eff][\\u0300-\\u036f]*", "gu");
/* eslint-enable no-misleading-character-class */
const same: Readonly<Record<string, string>> = {ς:"σ", ё:"е", ک:"ك", ی:"ي", ى:"ي", ہ:"ه", ـ:""};
const letters: Readonly<Record<string, string>> = {ł:"l", ø:"o", đ:"d", ı:"i", ß:"ss", æ:"ae", œ:"oe", ð:"d", þ:"th"};

const unmarked = (text: string) => text.normalize("NFD").replace(/\p{Mn}/gu, "");
/** A word without the accents of its Latin letters. */
const bare = (word: string) => word.replace(latin, letter => {
  const plain = unmarked(letter);
  return letters[plain] ?? plain;
});

function split(text: string): string[] {
  return text.normalize("NFKC").toLowerCase()
    // A mark after a Latin letter is that letter's own accent, and it is decided word by word.
    .replace(optional, found => /^\p{M}/u.test(found) && found.charCodeAt(0) < 0x370 ? found : unmarked(found))
    .replace(/[ςёکیىہـ]/gu, letter => same[letter] ?? letter).match(words) ?? [];
}

const runs = (word: string, length: number) => {
  const characters = Array.from(word);
  return characters.slice(length - 1).map((_, i) => characters.slice(i, i + length).join(""));
};

/** Everything a headline can be found by. A word with accents is there with and without them, so
 * whoever types none finds both. Writing without spaces is there by its single letters, its pairs and,
 * in Thai, its threes. */
export function headlineWords(text: string): Set<string> {
  return new Set(split(text).flatMap(word => {
    const most = reach(word);
    return most ? Array.from({length:most}, (_, i) => runs(word, i + 1)).flat() : [word, bare(word)];
  }));
}

/** The words a headline needs, in any order. */
export function searchWords(topic: string): string[] {
  return [...new Set(split(cleanTopic(topic)).flatMap(word => {
    const most = reach(word);
    return most ? runs(word, Math.min(most, Array.from(word).length)) : [word];
  }))];
}

/** All words must occur in the original or its English gloss. */
export function topicMatcher(topic: string): (title: string, gloss?: string) => boolean {
  if (!cleanTopic(topic)) return () => true;
  const asked = searchWords(topic);
  return (title, gloss) => {
    const has = headlineWords(title + "\n" + (gloss ?? ""));
    // Signs alone, such as "!!!", are no word.
    return asked.length > 0 && asked.every(word => has.has(word));
  };
}
