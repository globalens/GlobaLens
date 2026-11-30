interface Resource {
  path: string;
  encoded: number;
  decoded: number;
  transferred: number;
}

export interface Bytes {
  encoded: number;
  decoded: number;
  requests: number;
  cached: number;
}

function category(path: string, points: ReadonlySet<string>) {
  if (path.endsWith(".pmtiles")) return "tiles";
  if (path.endsWith(".woff2")) return "fonts";
  if (
    path === "/data/now.json" ||
    path.includes("/manifest/") ||
    points.has(path)
  )
    return "points";
  if (path.includes("/titles/") || path.includes("/hour/")) return "titles";
  if (/\.(js|mjs)$/.test(path)) return "scripts";
  return null;
}

export function payloads(
  resources: readonly Resource[],
  points: ReadonlySet<string>,
) {
  const totals: Partial<
    Record<"points" | "titles" | "tiles" | "fonts" | "scripts", Bytes>
  > = {};
  for (const entry of resources) {
    const group = category(entry.path, points);
    if (!group) continue;
    const total = (totals[group] ??= {
      encoded: 0,
      decoded: 0,
      requests: 0,
      cached: 0,
    });
    total.encoded += entry.encoded;
    total.decoded += entry.decoded;
    total.requests++;
    if (!entry.transferred && entry.encoded) total.cached++;
  }
  return totals;
}

export function percentiles(samples: readonly number[]) {
  if (
    !samples.length ||
    samples.some((value) => !Number.isFinite(value) || value < 0)
  ) {
    throw new Error("A timing sample must be finite and nonnegative");
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (fraction: number) => {
    const value = sorted[Math.ceil(sorted.length * fraction) - 1];
    if (value === undefined) throw new RangeError("Percentile falls outside the sample");
    return Math.round(value * 10) / 10;
  };
  return { p50: rank(0.5), p95: rank(0.95), max: rank(1) };
}
