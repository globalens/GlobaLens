// English lines made by the visitor's own browser (ADR-0043). The browser's Translator runs on the
// device: a headline is never sent anywhere. A language pack is downloaded only by a click, because
// the browser refuses otherwise and because the download is the visitor's to spend.

const TARGET = "en";
const MAX_LINE = 600; // The cap the published English lines have.
const MAX_KEPT = 3000;
const IDLE_MS = 60_000;
/** A headline that takes longer than this is given up, so the ones behind it get their turn. */
export const LINE_MS = 15_000;
/** Chrome also says "unavailable" when the disk is nearly full, so the answer is asked for again. */
const RECHECK_MS = 60_000;
const STORAGE_KEY = "globalens-translate";

interface Pair { sourceLanguage: string; targetLanguage: string }
interface Translator {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface DownloadMonitor {
  addEventListener(type: "downloadprogress", listener: (event: { loaded: number }) => void): void;
}
export interface TranslatorFactory {
  availability(pair: Pair): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  create(options: Pair & { signal: AbortSignal; monitor(monitor: DownloadMonitor): void }): Promise<Translator>;
}

/** What the reader can do about one language. `pack` needs a click and a download first. */
export type LanguageState = "checking" | "unsupported" | "pack" | "getting" | "failed" | "ready";

interface Language {
  state: LanguageState;
  progress: number | null;
  translator?: Translator;
  opening?: AbortController | undefined;
  running: boolean;
  /** When the browser was last asked, on the page's clock. */
  checked: number;
  idle?: ReturnType<typeof setTimeout>;
}
interface Wanted { title: string; lang: string; count: number }

export interface TranslationSummary {
  /** Languages on the page that each need a pack before their lines can be translated. */
  packs: readonly string[];
  /** Those of them whose last download failed. */
  failed: readonly string[];
  getting: readonly string[];
  progress: number | null;
}

const keyOf = (lang: string, title: string) => lang + "\n" + title;

/** `und` and `und-Arab` name no language, so no translator can be chosen for them. */
export const isKnownForeign = (lang: string) => !/^(?:und|en)(?:-|$)/i.test(lang) && lang !== "";

/** A model's output is untrusted text: one line, no control or direction-override characters. */
export function cleanLine(text: string): string {
  return Array.from(text.normalize("NFC").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").replace(/[\p{Cf}\p{Co}\p{Cn}]/gu, "").trim())
    .slice(0, MAX_LINE).join("");
}

export class DeviceTranslations {
  readonly #factory: () => TranslatorFactory | undefined;
  readonly #storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly #listeners = new Set<() => void>();
  readonly #languages = new Map<string, Language>();
  /** A finished line, or null where the translator gave nothing usable. */
  readonly #lines = new Map<string, string | null>();
  readonly #wanted = new Map<string, Wanted>();
  readonly #onPage = new Map<string, number>();
  #everything: boolean | null = null;
  #used = false;
  #summary: TranslationSummary = { packs: [], failed: [], getting: [], progress: null };

  constructor(factory: () => TranslatorFactory | undefined, storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {
    this.#factory = factory;
    this.#storage = storage;
  }

  subscribe = (notify: () => void) => {
    this.#listeners.add(notify);
    return () => { this.#listeners.delete(notify); };
  };

  get supported() { return this.#factory() !== undefined; }
  /** The visitor chose English lines for every headline, now or on an earlier visit. */
  get everything() {
    if (this.#everything === null) {
      try { this.#everything = this.#storage().getItem(STORAGE_KEY) === "all"; } catch { this.#everything = false; }
    }
    return this.#everything;
  }
  /** The choice for every headline is offered once one translation has worked. */
  get offered() { return this.supported && (this.#used || this.everything); }

  line = (lang: string, title: string) => this.#lines.get(keyOf(lang, title));
  stateOf = (lang: string): LanguageState => !this.supported || !isKnownForeign(lang) ? "unsupported"
    : this.#languages.get(lang)?.state ?? "checking";
  progressOf = (lang: string) => this.#languages.get(lang)?.progress ?? null;
  summary = () => this.#summary;

  /** A headline of this language is on the page. Asking what the browser can do downloads nothing. */
  present(lang: string): () => void {
    this.#onPage.set(lang, (this.#onPage.get(lang) ?? 0) + 1);
    const known = this.#languages.get(lang);
    if (!known || (known.state === "unsupported" && performance.now() - known.checked > RECHECK_MS)) void this.#check(lang);
    else this.#changed();
    return () => {
      const left = (this.#onPage.get(lang) ?? 1) - 1;
      if (left) this.#onPage.set(lang, left);
      else this.#onPage.delete(lang);
      this.#changed();
    };
  }

  /** Translate this headline as soon as its language is ready. The result is a release. */
  want(lang: string, title: string): () => void {
    const key = keyOf(lang, title);
    if (this.#lines.has(key)) return () => {};
    const item = this.#wanted.get(key) ?? { title, lang, count: 0 };
    item.count++;
    this.#wanted.set(key, item);
    if (!this.#languages.has(lang)) void this.#check(lang);
    else void this.#run(lang);
    return () => { if (--item.count <= 0) this.#wanted.delete(key); };
  }

  /** Forget a headline that got no line, so that asking for it again does something. */
  retry(lang: string, title: string) {
    if (this.#lines.get(keyOf(lang, title)) !== null) return;
    this.#lines.delete(keyOf(lang, title));
    this.#changed();
  }

  /** Call from a click: the browser starts a download only while it can see one. */
  get(lang: string) {
    const language = this.#languages.get(lang);
    if (!language || language.state === "unsupported" || language.state === "ready" || language.opening) return;
    language.state = "getting";
    language.progress = null;
    this.#changed();
    void this.#open(lang, language);
  }

  stop(lang: string) { this.#languages.get(lang)?.opening?.abort(); }

  /** Languages the browser already has start at once. Chrome spends a click on the first pack it is
   * asked for and refuses the rest, so each missing pack stays an offer of its own. */
  chooseEverything() {
    this.#everything = true;
    try { this.#storage().setItem(STORAGE_KEY, "all"); } catch { /* The choice lasts for this visit. */ }
    this.#changed();
  }
  chooseOne() {
    this.#everything = false;
    this.#used = true;
    try { this.#storage().removeItem(STORAGE_KEY); } catch { /* Nothing was kept. */ }
    for (const lang of this.#summary.getting) this.stop(lang);
    this.#changed();
  }

  async #check(lang: string) {
    const language: Language = { state: "checking", progress: null, running: false, checked: performance.now() };
    this.#languages.set(lang, language);
    const factory = this.#factory();
    let state: LanguageState = "unsupported";
    if (factory && isKnownForeign(lang)) {
      try {
        const answer = await factory.availability({ sourceLanguage: lang, targetLanguage: TARGET });
        state = answer === "available" ? "ready" : answer === "unavailable" ? "unsupported" : "pack";
      } catch { /* A pair the browser refuses to discuss is one it cannot translate. */ }
    }
    if (language.state !== "checking") return;
    language.state = state;
    this.#changed();
    if (state === "ready") void this.#run(lang);
  }

  async #open(lang: string, language: Language) {
    const factory = this.#factory();
    if (!factory) return;
    const opening = new AbortController();
    language.opening = opening;
    const downloading = language.state === "getting";
    // A stop must work even where the browser ignores the signal during a download.
    const stopped = new Promise<never>((_, reject) => {
      opening.signal.addEventListener("abort", () => reject(opening.signal.reason as Error), { once: true });
    });
    try {
      const created = factory.create({
        sourceLanguage: lang, targetLanguage: TARGET, signal: opening.signal,
        monitor: monitor => monitor.addEventListener("downloadprogress", ({ loaded }) => {
          if (opening.signal.aborted || !downloading) return;
          const percent = Math.floor(Math.min(1, Math.max(0, loaded)) * 100);
          if (percent !== language.progress) { language.progress = percent; this.#changed(); }
        }),
      });
      created.then(translator => { if (opening.signal.aborted) translator.destroy(); }, () => {});
      language.translator = await Promise.race([created, stopped]);
      language.state = "ready";
    } catch (error) {
      language.state = opening.signal.aborted || (error as Error | null)?.name === "NotAllowedError" ? "pack" : "failed";
    } finally {
      language.opening = undefined;
      language.progress = null;
      this.#changed();
    }
    if (language.state === "ready") void this.#run(lang);
  }

  /** One title at a time, because the browser queues them anyway and a moved globe drops the rest. */
  async #run(lang: string) {
    const language = this.#languages.get(lang);
    if (!language || language.running || language.state !== "ready") return;
    clearTimeout(language.idle);
    language.running = true;
    try {
      for (;;) {
        const next = [...this.#wanted].find(([, item]) => item.lang === lang);
        if (!next) break;
        const [key, { title }] = next;
        let line = "";
        const limit = new AbortController();
        const late = new Promise<never>((_, reject) => {
          limit.signal.addEventListener("abort", () => reject(limit.signal.reason as Error), { once: true });
        });
        late.catch(() => {});
        const timer = setTimeout(() => {
          limit.abort();
          language.opening?.abort();
        }, LINE_MS);
        try {
          if (!language.translator) {
            await this.#open(lang, language);
            // The pack is on this device. Only opening it took too long.
            if (limit.signal.aborted) language.state = "ready";
            else if (!language.translator) break;
          }
          if (language.translator) line = cleanLine(await Promise.race([language.translator.translate(title, { signal: limit.signal }), late]));
        } catch { /* This title has no line; the next one may. */ } finally {
          clearTimeout(timer);
        }
        if (limit.signal.aborted) {
          // The browser answers in turn, so a stuck translator would hold up the next headline too.
          language.translator?.destroy();
          delete language.translator;
        }
        this.#wanted.delete(key);
        this.#lines.set(key, line || null);
        if (this.#lines.size > MAX_KEPT) this.#lines.delete(this.#lines.keys().next().value ?? "");
        if (line) this.#used = true;
        this.#changed();
      }
    } finally {
      language.running = false;
    }
    // Each open translator holds a model in memory. It opens again from the disk when needed.
    language.idle = setTimeout(() => {
      if (language.running) return;
      language.translator?.destroy();
      delete language.translator;
    }, IDLE_MS);
  }

  #changed() {
    const inState = (...states: LanguageState[]) => [...this.#onPage.keys()].filter(lang => states.includes(this.stateOf(lang)));
    const getting = inState("getting");
    const known = getting.map(this.progressOf);
    const progress = known.length && known.every(value => value !== null)
      ? Math.floor(known.reduce((sum, value) => sum + value, 0) / known.length) : null;
    const next = { packs: inState("pack", "failed"), failed: inState("failed"), getting, progress };
    if (JSON.stringify(next) !== JSON.stringify(this.#summary)) this.#summary = next;
    for (const notify of this.#listeners) notify();
  }
}

export const deviceTranslations = new DeviceTranslations(
  () => typeof window === "undefined" ? undefined : (window as Window & { Translator?: TranslatorFactory }).Translator,
  () => window.localStorage,
);
