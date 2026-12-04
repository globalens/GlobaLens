import type {decodePointShard, DecodedPointShard} from "@globalens/lens/point-shard";

type Args = Parameters<typeof decodePointShard>;
export type DecodeReply = {data:DecodedPointShard; vectors:Float32Array} | {error:true};

export async function decodeLocally(...args:Args) {
  const {decodePointShard} = await import("@globalens/lens/point-shard");
  return decodePointShard(...args);
}

/** Only one shard is in flight in the bounded window reader. Keep its original bytes in
 * this thread until the worker replies, so a blocked or lost worker costs no second fetch. */
export function openPointDecoder(signal:AbortSignal, remember:(data:DecodedPointShard, vectors:Float32Array)=>void) {
  let worker: Worker | undefined;
  let retryLocally: (()=>void) | undefined;
  function close() {
    worker?.terminate();
    worker = undefined;
  }
  function unavailable() {
    close();
    retryLocally?.();
  }
  try {
    worker = new Worker(new URL("./point-decode.worker.ts",import.meta.url), {type:"module"});
    worker.onerror = event => { event.preventDefault(); unavailable(); };
  } catch { /* Worker construction may be blocked by browser policy. */ }

  async function decode(...args:Args):Promise<DecodedPointShard> {
    signal.throwIfAborted();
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
  return {decode,close};
}
