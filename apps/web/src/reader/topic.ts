export function cleanTopic(text: string): string {
  return Array.from(text.trim().replace(/\s+/gu, " ")).slice(0, 96).join("");
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase();
}

/** User-entered keywords are literal substrings in an original or its English gloss. */
export function topicMatcher(topic: string): (title: string, gloss?: string) => boolean {
  const words = normalize(cleanTopic(topic)).split(" ").filter(Boolean);
  if (!words.length) return () => true;
  return (title, gloss) => {
    const haystack = normalize(title + "\n" + (gloss ?? ""));
    return words.every(word => haystack.includes(word));
  };
}
