export function cleanTopic(text: string): string {
  return Array.from(text.trim().replace(/\s+/gu, " ")).slice(0, 96).join("");
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase();
}

const wordCharacter = "[\\p{L}\\p{M}\\p{N}]";
const wordEdge = new RegExp(wordCharacter, "u");
// These scripts commonly write words together. Keep literal matching within their runs.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function needsBoundary(character: string) {
  return wordEdge.test(character) && !unspaced.test(character);
}

/** All terms must occur in the original or its English gloss. */
export function topicMatcher(topic: string): (title: string, gloss?: string) => boolean {
  const words = normalize(cleanTopic(topic)).split(" ").filter(Boolean);
  if (!words.length) return () => true;
  const terms = words.map(word => {
    const characters = Array.from(word);
    const before = needsBoundary(characters[0] ?? "") ? `(?<!${wordCharacter})` : "";
    const after = needsBoundary(characters.at(-1) ?? "") ? `(?!${wordCharacter})` : "";
    const literal = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(before + literal + after, "u");
  });
  return (title, gloss) => {
    const haystack = normalize(title + "\n" + (gloss ?? ""));
    return terms.every(term => term.test(haystack));
  };
}
