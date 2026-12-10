import { createLensCap, decodeUnitVectors } from "../packages/lens/src/kernel/cap";
import { prepareReadout } from "../packages/lens/src/kernel/readout";
import { selectPointRows } from "../packages/lens/src/kernel/selection";
import { decodePointShard } from "../packages/lens/src/point-shard";
import { readNowResponse, FIRST_LOAD_BYTES } from "../apps/web/src/data/point-window-http";
import { loadPointWindow } from "../apps/web/src/data/point-window";
import type { WorkerRequest, WorkerReply } from "../apps/web/src/lens/spatial-protocol";
// The runner supplies the optional historical query from git via a virtual esbuild module.
import { LensQuery as BaselineQuery } from "selection-baseline";

export async function measure(maxPoints: number, method: "worker" | "typed" | "baseline" | "readout") {
  const signal = new AbortController().signal;
  const base = new URL("/data/", location.href).href;
  const now = await readNowResponse(await fetch(base + "now.json"), FIRST_LOAD_BYTES);
  const window = await loadPointWindow({ base, now, signal, maxPoints, decode:decodePointShard });
  if (!window.pointRows) throw new Error("The selected data window is empty");
  const vectors = new Map(window.entries.map(entry => {
    const { x, y, z } = entry.data.points;
    return [entry, decodeUnitVectors(x, y, z)];
  }));
  const columns = window.entries.map(entry => {
    const { iv, lang, cell } = entry.data.points;
    return { iv, lang, cell, vectors:vectors.get(entry)! };
  });
  let seed = 20261110;
  const nextCentre = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    let row = Math.floor(seed / 2 ** 32 * window.pointRows);
    for (const part of columns) {
      if (row < part.iv.length) {
        const x = part.vectors[row * 3]!;
        const y = part.vectors[row * 3 + 1]!;
        const z = part.vectors[row * 3 + 2]!;
        return [Math.atan2(y, x) * 180 / Math.PI, Math.asin(z) * 180 / Math.PI] as const;
      }
      row -= part.iv.length;
    }
    throw new Error("No point at sampled row");
  };
  const start = performance.now();
  const worker = method === "worker" ? new Worker("/worker.js", { type:"module" }) : null;
  const request = (message: WorkerRequest) => new Promise<WorkerReply>((resolve, reject) => {
    worker!.onmessage = event => resolve(event.data);
    worker!.onerror = error => reject(new Error(error.message));
    worker!.postMessage(message);
  });
  if (worker) await request({ type:"window", version:1, columns });
  const readout = method === "readout" ? prepareReadout(columns.map((part, i) => ({
    vectors:part.vectors, lang:part.lang, outlet:window.entries[i]!.data.points.outlet,
  }))) : null;
  const setupMs = performance.now() - start;
  const cohorts: Record<string, { p50:number; p95:number; max:number }> = {};
  let requestId = 0;
  try {
    for (const km of [25, 500, 3000]) {
      for (const language of [null, 0]) {
        const elapsed: number[] = [];
        for (let i = 0; i < 105; i++) {
          const [longitude, latitude] = nextCentre();
          const cap = createLensCap(longitude, latitude, km / 6371);
          await new Promise(resolve => setTimeout(resolve, 0));
          const start = performance.now();
          if (worker) await request({ type:"select", version:1, id:++requestId, cap, language });
          else if (readout) readout(cap, language);
          else if (method === "baseline") new BaselineQuery(base, window.entries, cap, (entry: typeof window.entries[number]) => vectors.get(entry), fetch, undefined, language);
          else columns.map(part => selectPointRows(part, cap, language));
          if (i >= 5) elapsed.push(performance.now() - start);
        }
        elapsed.sort((a, b) => a - b);
        cohorts[km + "/" + (language ?? "all")] = { p50:elapsed[49]!, p95:elapsed[94]!, max:elapsed[99]! };
      }
    }
  } finally {
    worker?.terminate();
  }
  return { rows:window.pointRows, shards:columns.length, setupMs, cohorts };
}
