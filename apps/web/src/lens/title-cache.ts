// Only fully validated immutable objects from one data plane live here. Store bytes rather
// than expanded JS strings so the memory cap is measurable; the active query owns its rows.
export interface TitleRef { key: string; bytes: number; rows: number }
type Kind = "index" | "city" | "area";
const MAX_BYTES = 1_000_000;
const MAX_OBJECTS = 64;
const key = (kind: Kind, ref: TitleRef) => `${kind}/${ref.rows}/${ref.bytes}/${ref.key}`;

export class TitleCache {
  readonly base: string;
  readonly #objects = new Map<string, Uint8Array>();
  #bytes = 0;
  constructor(base: string) {
    this.base = base;
  }
  has(kind: Kind, ref: TitleRef): boolean {
    return this.#objects.has(key(kind, ref));
  }
  get(kind: Kind, ref: TitleRef): Uint8Array | undefined {
    const id = key(kind, ref);
    const bytes = this.#objects.get(id);
    if (bytes) {
      this.#objects.delete(id);
      this.#objects.set(id, bytes);
    }
    return bytes;
  }
  remember(kind: Kind, ref: TitleRef, bytes: Uint8Array): void {
    const id = key(kind, ref);
    if (bytes.byteLength !== ref.bytes || ref.bytes > MAX_BYTES || this.#objects.has(id)) return;
    while (this.#objects.size >= MAX_OBJECTS || this.#bytes + bytes.byteLength > MAX_BYTES) {
      const oldest = this.#objects.entries().next().value;
      if (!oldest) break;
      this.#objects.delete(oldest[0]);
      this.#bytes -= oldest[1].byteLength;
    }
    // A decoded Fetch stream chunk may be a small view of a larger backing store.
    const owned = bytes.buffer.byteLength === bytes.byteLength ? bytes : bytes.slice();
    this.#objects.set(id, owned);
    this.#bytes += owned.byteLength;
  }
}
