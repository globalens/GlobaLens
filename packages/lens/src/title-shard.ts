/** Total title-data allowance for one settle or one user-requested continuation. */
export const TITLE_STEP_BYTES = 250_000;

/** A single immutable object named by a cell or country title reference in the manifest. */
export class TitleShardRead {
  readonly #url: string;
  readonly #bytes: number;
  readonly #fetch: typeof fetch;
  #received = 0;
  #parts: Uint8Array[] = [];
  #complete: Uint8Array | null = null;
  #reading = false;

  constructor(url: string, bytes: number, fetcher: typeof fetch = fetch) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0) {
      throw new RangeError("Expected a positive title shard size from the manifest");
    }
    this.#url = url;
    this.#bytes = bytes;
    this.#fetch = fetcher;
  }

  /** Confirmed bytes retained for this object, including earlier steps. */
  get received(): number {
    return this.#received;
  }

  /** Spend at most the caller's remaining allowance on this object. A null result needs
   * another step. Failed reads leave the last confirmed offset available for a later retry. */
  async read(remaining: number, signal?: AbortSignal): Promise<Uint8Array | null> {
    if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > TITLE_STEP_BYTES) {
      throw new RangeError("Invalid remaining title budget");
    }
    if (this.#complete || remaining === 0) return this.#complete;
    if (this.#reading) throw new Error("A read of this shard is already in progress");
    this.#reading = true;
    try {
      const length = Math.min(remaining, this.#bytes - this.#received);
      const end = this.#received + length - 1;
      const partial = length !== this.#bytes;
      const expectedRange = `bytes ${this.#received}-${end}/${this.#bytes}`;
      // Window.fetch is a platform function and cannot be invoked with this reader as receiver.
      const fetcher = this.#fetch;
      const response = await fetcher(this.#url, {
        headers: partial ? { Range: `bytes=${this.#received}-${end}` } : {},
        signal: signal ?? null,
        credentials: "omit",
        redirect: "error",
      });
      const encoding = response.headers.get("Content-Encoding");
      const declared = response.headers.get("Content-Length");
      const contentRange = response.headers.get("Content-Range")?.toLowerCase();
      const validStatus = partial
        ? response.status === 206 && contentRange === expectedRange
        : response.status === 200;
      const validLength = declared === null || (/^\d+$/.test(declared) && Number(declared) === length);
      if (!validStatus || !validLength || (encoding !== null && encoding.toLowerCase() !== "identity")) {
        await response.body?.cancel();
        throw new Error("Title shard response does not match the requested bytes");
      }

      const part = await readExact(response.body, length);
      signal?.throwIfAborted();
      if (end + 1 === this.#bytes) {
        if (this.#parts.length === 0) {
          this.#complete = part;
        } else {
          const complete = new Uint8Array(this.#bytes);
          let offset = 0;
          for (const previous of this.#parts) {
            complete.set(previous, offset);
            offset += previous.length;
          }
          complete.set(part, offset);
          this.#complete = complete;
          this.#parts = [];
        }
      } else {
        this.#parts.push(part);
      }
      this.#received += length;
      return this.#complete;
    } finally {
      this.#reading = false;
    }
  }
}

async function readExact(body: ReadableStream<Uint8Array> | null, length: number): Promise<Uint8Array> {
  if (!body) throw new Error("Missing title shard body");
  const reader = body.getReader();
  const bytes = new Uint8Array(length);
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > length - received) {
        await reader.cancel();
        throw new Error("Title shard body exceeds the requested bytes");
      }
      bytes.set(value, received);
      received += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (received !== length) throw new Error("Truncated title shard body");
  return bytes;
}
