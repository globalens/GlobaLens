import type {decodePointShard, DecodedPointShard} from "@globalens/lens/point-shard";
import {dayFetch} from "./day-limit";

type Args = Parameters<typeof decodePointShard>;
export type DecodeReply = {data:DecodedPointShard; vectors:Float32Array} | {error:true};

export const loadDecoder = () => import("@globalens/lens/point-shard");

export async function decodeLocally(...args:Args) {
  const {decodePointShard} = await loadDecoder();
  return decodePointShard(...args);
}

/** The bounded window reader hands over one shard at a time. Keep its original bytes in
 * this thread until the worker replies, so a blocked or lost worker costs no second fetch.
 * Load the window with `fetcher`: the worker starts with the first request for a point file, and not
 * at all when there is none. */
export function openPointDecoder(signal:AbortSignal, remember:(data:DecodedPointShard, vectors:Float32Array)=>void) {
  let worker: Worker | undefined;
  let started = false;
  let retryLocally: (()=>void) | undefined;
  function close() {
    worker?.terminate();
    worker = undefined;
  }
  function unavailable() {
    close();
    retryLocally?.();
  }
  function start() {
    if (started) return;
    started = true;
    try {
      worker = new Worker(new URL("./point-decode.worker.ts",import.meta.url), {type:"module"});
      worker.onerror = event => { event.preventDefault(); unavailable(); };
    } catch { /* Worker construction may be blocked by browser policy. */ }
  }
  const fetcher: typeof fetch = (input,init) => {
    if (String(input).endsWith(".arrow")) start();
    return dayFetch(input,init);
  };

  async function decode(...args:Args):Promise<DecodedPointShard> {
    signal.throwIfAborted();
    start();
    const active = worker;
    if (!active) return decodeLocally(...args);
    return new Promise((resolve,reject) => {
      const timeout = setTimeout(unavailable,10_000);
      const cleanup = () => {
        clearTimeout(timeout);
        signal.removeEventListener("abort",abort);
        retryLocally = undefined;
        active.onmessage = null;
      };
      function abort() { cleanup(); reject(signal.reason); }
      signal.addEventListener("abort",abort,{once:true});
      retryLocally = () => { cleanup(); resolve(decodeLocally(...args)); };
      active.onmessage = ({data}:MessageEvent<DecodeReply>) => {
        cleanup();
        if ("error" in data) { reject(new Error("Invalid point shard")); return; }
        remember(data.data,data.vectors);
        resolve(data.data);
      };
      try { active.postMessage(args); }
      catch { unavailable(); }
    });
  }
  return {decode,fetcher,close};
}
