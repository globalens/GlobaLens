// Run one language per process so closing the job releases the engine and its model.
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const [directory, lang] = process.argv.slice(2);
const lock = JSON.parse(await readFile(new URL("../../../models.lock", import.meta.url)));
const model = lock.models[lang];
if (!model) throw new Error("Unknown language in models.lock");
const moduleURL = pathToFileURL(join(directory, lock.runtime.sha256, "translator.js"));
const { BatchTranslator, TranslatorBacking } = await import(moduleURL.href);

class LocalModels extends TranslatorBacking {
  // The misspelling is part of Bergamot's public 0.4.9 interface.
  async loadModelRegistery() {
    return [{ from: lang, to: "en" }];
  }
  async loadTranslationModel() {
    const read = async (part) => {
      const expected = model.files[part].sha256;
      const bytes = await readFile(join(directory, expected));
      if (createHash("sha256").update(bytes).digest("hex") !== expected)
        throw new Error("Model does not match models.lock");
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    };
    return { model: await read("model"), shortlist: await read("lexicalShortlist"), vocabs: [await read("vocab")] };
  }
}

const options = { workers: 1, batchSize: 16, pivotLanguage: null };
const engine = new BatchTranslator(options, new LocalModels(options));
try {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  // Line-delimited batches give the caller a bounded cache and a durable restart point.
  for await (const line of input) {
    const titles = JSON.parse(line);
    if (!Array.isArray(titles) || titles.length > 64 || titles.some(t => typeof t !== "string"))
      throw new Error("Invalid translation batch");
    const translated = await Promise.all(titles.map(async (text) => {
      const result = await engine.translate({ from: lang, to: "en", text, html: false, qualityScores: false });
      return result.target.text;
    }));
    if (!process.stdout.write(JSON.stringify(translated) + "\n")) await once(process.stdout, "drain");
  }
} finally {
  engine.delete();
}
