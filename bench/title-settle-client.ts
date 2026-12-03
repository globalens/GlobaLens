// Executed in Chromium; only aggregates cross back into the Node benchmark.
import { createLensCap, decodeUnitVectors } from "../packages/lens/src/kernel/cap";
import { decodePointShard } from "../packages/lens/src/point-shard";
import { readNowResponse, FIRST_LOAD_BYTES } from "../apps/web/src/data/point-window-http";
import { loadPointWindow } from "../apps/web/src/data/point-window";
import { LensQuery } from "../apps/web/src/lens/query";

const PLACES = 100;
const RADIUS_KM = 3_000;
const SEED = 20261110;

function distribution(values: number[]) {
  values.sort((a, b) => a - b);
  // Nearest-rank percentiles for exactly 100 observations.
  return { p50: values[49]!, p95: values[94]!, max: values[99]! };
}

export async function measure() {
  let seed = SEED;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  const signal = new AbortController().signal;
  const base = new URL("/data/", location.href).href;
  performance.setResourceTimingBufferSize(1_000);
  const pointer = await readNowResponse(await fetch(base + "now.json"), FIRST_LOAD_BYTES);
  const window = await loadPointWindow({ base, now: pointer, maxPoints: 100_000, signal, decode: decodePointShard });
  const vectors = new Map(window.entries.map(entry => {
    const { x, y, z } = entry.data.points;
    return [entry, decodeUnitVectors(x, y, z)];
  }));
  const pointRows = window.entries.reduce((sum, entry) => sum + entry.data.points.key.length, 0);
  if (!pointRows) throw new Error("Replay has no located points for sampling");

  function locatedCenter(): [number, number] {
    let row = Math.floor(random() * pointRows);
    for (const array of vectors.values()) {
      const n = array.length / 3;
      if (row < n) {
        return [
          Math.atan2(array[3 * row + 1]!, array[3 * row]!) * 180 / Math.PI,
          Math.asin(array[3 * row + 2]!) * 180 / Math.PI,
        ];
      }
      row -= n;
    }
    throw new Error("Point sampling index is outside the decoded window");
  }

  async function cohort(observed: boolean) {
    const decoded: number[] = [], encoded: number[] = [], transfer: number[] = [];
    const requests: number[] = [], rows: number[] = [];
    let empty = 0, more = 0;
    for (let i = 0; i < PLACES; i++) {
      const [lon, lat] = observed ? locatedCenter() : [
        360 * random() - 180, Math.asin(2 * random() - 1) * 180 / Math.PI,
      ];
      const cap = createLensCap(lon!, lat!, RADIUS_KM / 6371);
      performance.clearResourceTimings();
      let issued = 0;
      const query = new LensQuery(base, window.entries, cap, e => vectors.get(e)!, (url, init) => {
        issued++;
        return fetch(url, { ...init, cache: "no-store" });
      });
      const hits = await query.next(signal);
      const timing = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter(e => e.name.startsWith(base));
      if (timing.length !== issued || timing.some(e => !e.transferSize || !e.decodedBodySize)) {
        throw new Error("Resource timing missing for a title or index request");
      }
      const sum = (field: "encodedBodySize" | "decodedBodySize" | "transferSize") =>
        timing.reduce((total, entry) => total + entry[field], 0);
      decoded.push(sum("decodedBodySize"));
      encoded.push(sum("encodedBodySize"));
      transfer.push(sum("transferSize"));
      requests.push(timing.length);
      rows.push(hits.rows.length);
      if (!hits.rows.length) empty++;
      if (hits.more) more++;
    }
    return {
      decoded_body_bytes: distribution(decoded), encoded_body_bytes: distribution(encoded),
      browser_transfer_estimate: distribution(transfer), requests: distribution(requests),
      displayed_rows: distribution(rows), empty, more_available: more,
    };
  }
  return {
    seed: SEED, samples_per_cohort: PLACES, radius_km: RADIUS_KM, mobile_point_cap: 100_000,
    point_rows: pointRows, limited: window.limited,
    cohorts: { uniform_globe: await cohort(false), located_rows: await cohort(true) },
  };
}
