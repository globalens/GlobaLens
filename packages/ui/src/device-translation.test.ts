import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { cleanLine, DeviceTranslations, type TranslatorFactory } from "./device-translation";

type Availability = Awaited<ReturnType<TranslatorFactory["availability"]>>;

/** A browser translator whose downloads the test finishes, fails or leaves hanging. */
function browser(packs: Record<string, Availability>) {
  const asked: string[] = [];
  const translated: string[] = [];
  const open = new Map<string, { progress(loaded: number): void; finish(): void; fail(name: string): void }>();
  const destroyed: string[] = [];
  const factory: TranslatorFactory = {
    availability: ({ sourceLanguage }) => Promise.resolve(packs[sourceLanguage] ?? "unavailable"),
    create: ({ sourceLanguage: lang, monitor }) => new Promise((resolve, reject) => {
      asked.push(lang);
      let listener: ((event: { loaded: number }) => void) | undefined;
      monitor({ addEventListener: (_, given) => { listener = given; } });
      const translator = {
        translate: (text: string) => { translated.push(text); return Promise.resolve("English of " + text); },
        destroy: () => { destroyed.push(lang); },
      };
      open.set(lang, {
        progress: loaded => listener?.({ loaded }),
        finish: () => { packs[lang] = "available"; resolve(translator); },
        fail: name => reject(new DOMException("refused", name)),
      });
      if (packs[lang] === "available") resolve(translator);
    }),
  };
  return { factory, asked, translated, open, destroyed };
}
function memory(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  return { kept, storage: () => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
    removeItem: (key: string) => { kept.delete(key); },
  }) };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test("a pack downloads only when asked, reports progress, and then the waiting headline is translated", async () => {
  const { factory, asked, translated, open } = browser({ ar: "downloadable" });
  const store = new DeviceTranslations(() => factory, memory().storage);
  store.present("ar");
  store.want("ar", "عنوان");
  await settle();
  expect(store.stateOf("ar")).toBe("pack");
  expect(asked).toEqual([]);

  store.get("ar");
  expect(asked).toEqual(["ar"]);
  expect([store.stateOf("ar"), store.progressOf("ar")]).toEqual(["getting", null]);
  open.get("ar")?.progress(0.426);
  expect(store.progressOf("ar")).toBe(42);
  open.get("ar")?.finish();
  await settle();
  expect(translated).toEqual(["عنوان"]);
  expect(store.line("ar", "عنوان")).toBe("English of عنوان");
});

test("Stop works even when the browser never answers, and a late translator is closed", async () => {
  const { factory, open, destroyed } = browser({ hi: "downloadable" });
  const store = new DeviceTranslations(() => factory, memory().storage);
  store.present("hi");
  await settle();
  store.get("hi");
  store.stop("hi");
  await settle();
  expect(store.stateOf("hi")).toBe("pack");
  open.get("hi")?.finish();
  await settle();
  expect(store.stateOf("hi")).toBe("pack");
  expect(destroyed).toEqual(["hi"]);
});

test("a failed download can be tried again; a click the browser did not count is only an offer", async () => {
  const { factory, open } = browser({ ja: "downloadable", ru: "downloadable" });
  const store = new DeviceTranslations(() => factory, memory().storage);
  store.present("ja"); store.present("ru");
  await settle();
  store.get("ja"); store.get("ru");
  open.get("ja")?.fail("NetworkError");
  open.get("ru")?.fail("NotAllowedError");
  await settle();
  expect([store.stateOf("ja"), store.stateOf("ru")]).toEqual(["failed", "pack"]);
  expect(store.summary()).toMatchObject({ packs: ["ja", "ru"], failed: ["ja"] });
  store.get("ja");
  open.get("ja")?.finish();
  await settle();
  expect(store.stateOf("ja")).toBe("ready");
});

test("choosing every headline downloads nothing, is remembered, and can be turned off", async () => {
  const { factory, asked } = browser({ es: "available", hi: "downloadable" });
  const { kept, storage } = memory();
  const store = new DeviceTranslations(() => factory, storage);
  store.present("es"); store.present("hi");
  await settle();
  expect(store.offered).toBe(false);
  store.want("es", "Titular");
  await settle();
  expect(store.offered).toBe(true);
  store.chooseEverything();
  await settle();
  expect(asked).toEqual(["es"]);
  expect(store.summary().packs).toEqual(["hi"]);
  expect(new DeviceTranslations(() => factory, storage).everything).toBe(true);
  store.chooseOne();
  expect(kept.size).toBe(0);
  expect(new DeviceTranslations(() => factory, storage).everything).toBe(false);
});

test("a headline that leaves the page before its turn is not translated", async () => {
  const { factory, translated, open } = browser({ es: "downloadable" });
  const store = new DeviceTranslations(() => factory, memory().storage);
  store.present("es");
  await settle();
  const release = store.want("es", "Primero");
  store.want("es", "Segundo");
  store.get("es");
  release();
  open.get("es")?.finish();
  await settle();
  expect(translated).toEqual(["Segundo"]);
});

test("an idle translator is closed and opens again without a click", async () => {
  const { factory, asked, destroyed } = browser({ es: "available" });
  const store = new DeviceTranslations(() => factory, memory().storage);
  store.present("es");
  store.want("es", "Uno");
  await vi.advanceTimersByTimeAsync(61_000);
  expect(destroyed).toEqual(["es"]);
  store.want("es", "Dos");
  await settle();
  expect(asked).toEqual(["es", "es"]);
  expect(store.line("es", "Dos")).toBe("English of Dos");
});

test("no translator, an unknown language and blocked storage are all safe", async () => {
  const none = new DeviceTranslations(() => undefined, () => { throw new Error("blocked"); });
  none.present("ar");
  await settle();
  expect([none.supported, none.offered, none.everything, none.stateOf("ar")]).toEqual([false, false, false, "unsupported"]);
  none.chooseEverything();
  expect(none.everything).toBe(true);

  const { factory, asked } = browser({ ar: "available" });
  const store = new DeviceTranslations(() => factory, memory().storage);
  store.present("und-Arab"); store.present("sw");
  await settle();
  expect([store.stateOf("und-Arab"), store.stateOf("sw")]).toEqual(["unsupported", "unsupported"]);
  expect(asked).toEqual([]);
});

test("a translator's answer becomes one plain line", () => {
  const override = String.fromCodePoint(0x202e);
  const zeroWidth = String.fromCodePoint(0x200b);
  expect(cleanLine("  A" + override + "b\n\tc" + zeroWidth + " ")).toBe("Ab c");
  expect(cleanLine("<b>x</b>")).toBe("<b>x</b>");
  expect(cleanLine("x".repeat(900))).toHaveLength(600);
  expect(cleanLine(" \n ")).toBe("");
});
