// The files of a point window, asked for at once. One after another, each of them costs a trip to the
// server, and a desktop's first window has about twenty.
import { boundedBody } from "./point-window-http";
import type { WindowPointRef } from "./point-window";

/** Reads that share a slow line all take longer, so none has a deadline of its own. They stop when no
 * byte of any of them has come for this long. */
export const SILENCE_MS = 10_000;

interface Reads<T> {
  base: string;
  signal: AbortSignal;
  fetcher: typeof fetch;
  decode: (bytes: Uint8Array, ref: WindowPointRef) => T | Promise<T>;
}

/** Let the page do what waits, such as the next frame. A timer would wait a second in a background tab. */
const breathe = () => new Promise<void>(resolve => {
  const {port1, port2} = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});

/** Read and decode every file, or fail with the first error and stop the rest. Files decode one at a
 * time, as they come in, and the globe can draw between two of them. */
export async function readTogether<T>(refs: readonly WindowPointRef[], {base, signal, fetcher, decode}: Reads<T>) {
  signal.throwIfAborted();
  const loaded = new Map<string, T>();
  if (!refs.length) return loaded;
  const stop = new AbortController();
  const either = AbortSignal.any([signal, stop.signal]);
  let clock: ReturnType<typeof setTimeout> | undefined;
  let reading = refs.length;
  const heard = () => {
    clearTimeout(clock);
    if (reading) clock = setTimeout(() => stop.abort(new DOMException("the data plane went silent", "TimeoutError")), SILENCE_MS);
  };
  heard();
  let turn = Promise.resolve();
  try {
    await Promise.all(refs.map(async ref => {
      const response = await fetcher(new URL(ref.key, base), {signal: either, credentials: "omit", redirect: "error"});
      heard();
      const bytes = await boundedBody(response, ref.bytes, heard);
      either.throwIfAborted();
      if (bytes.length !== ref.bytes) throw new Error("short point-shard body");
      reading--;
      heard();
      turn = turn.then(async () => {
        either.throwIfAborted();
        loaded.set(ref.key, await decode(bytes, ref));
        either.throwIfAborted();
        await breathe();
      });
      await turn;
    }));
  } finally {
    clearTimeout(clock);
    stop.abort();
  }
  return loaded;
}
