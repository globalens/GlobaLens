import { parseUtcTimestamp, type StreamName } from "./now";
import { boundedBody, readJson } from "./point-window-http";

const QUARTER = 15 * 60_000;
const DAY = 24 * 60 * 60_000;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw Error("Invalid statistics record");
  return value as Record<string, unknown>;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw Error("Invalid statistics count");
  return value;
}
function optional(value: unknown) {
  return value === null ? null : count(value);
}

function stream(value: unknown, slots: number) {
  const fields = record(value);
  const expected = count(fields["expected"]);
  const known_gaps = count(fields["known_gaps"]);
  const published = count(fields["published"]);
  const grid_30m = count(fields["grid_30m"]);
  const ledger_30m = "ledger_30m" in fields ? count(fields["ledger_30m"]) : null;
  const complete_24h = count(fields["complete_24h"]);
  const observed_lag_n = count(fields["observed_lag_n"]);
  const observed_p50_s = optional(fields["observed_p50_s"]);
  const observed_p95_s = optional(fields["observed_p95_s"]);
  if (
    expected + known_gaps !== slots ||
    (ledger_30m !== null && ledger_30m > grid_30m + known_gaps) ||
    grid_30m > complete_24h ||
    complete_24h > published ||
    published > expected ||
    observed_lag_n > published
  )
    throw Error("Inconsistent stream counts");
  if (
    observed_lag_n === 0
      ? observed_p50_s !== null || observed_p95_s !== null
      : observed_p50_s === null ||
        observed_p95_s === null ||
        observed_p50_s > observed_p95_s
  )
    throw Error("Inconsistent lag evidence");
  return {
    expected,
    known_gaps,
    published,
    grid_30m,
    ledger_30m,
    complete_24h,
    observed_lag_n,
    observed_p50_s,
    observed_p95_s,
  };
}
/** Damaged files the publisher leaves out until a worker has rebuilt them. */
function setAside(value: unknown) {
  const fields = record(value);
  return { now: count(fields["now"]), repaired_7d: count(fields["repaired_7d"]) };
}
export type StreamStats = ReturnType<typeof stream>;

export function parseStats(value: unknown) {
  const fields = record(value);
  const start = parseUtcTimestamp(fields["start"]),
    end = parseUtcTimestamp(fields["end"]);
  const generated = parseUtcTimestamp(fields["generated_at"]);
  if (
    fields["v"] !== 1 ||
    start === null ||
    end === null ||
    generated === null ||
    start % QUARTER !== 0 ||
    end % QUARTER !== 0 ||
    end <= start ||
    end - start > 7 * DAY ||
    generated - end < DAY
  )
    throw Error("Invalid or immature statistics window");
  const slots = (end - start) / QUARTER;
  const raw = record(fields["streams"]);
  const streams: Record<StreamName, StreamStats> = {
    english: stream(raw["english"], slots),
    translated: stream(raw["translated"], slots),
  };
  if ((streams.english.ledger_30m === null) !== (streams.translated.ledger_30m === null))
    throw Error("Inconsistent full-grid evidence");
  const pub = record(fields["publisher"]);
  const completed_passes = count(pub["completed_passes"]),
    measured_passes = count(pub["measured_passes"]);
  const puts = optional(pub["puts"]),
    bytes = optional(pub["bytes"]);
  if (
    measured_passes > completed_passes ||
    (measured_passes === 0) !== (puts === null) ||
    (measured_passes === 0) !== (bytes === null)
  )
    throw Error("Inconsistent publisher evidence");
  return {
    start,
    end,
    generated,
    streams,
    publisher: { completed_passes, measured_passes, puts, bytes },
    set_aside: "set_aside" in fields ? setAside(fields["set_aside"]) : null,
  };
}
export type StatsReport = ReturnType<typeof parseStats>;

export async function fetchStats(
  base: string,
  signal: AbortSignal,
): Promise<StatsReport> {
  const response = await fetch(new URL("stats.json", base), {
    signal,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  });
  return parseStats(readJson(await boundedBody(response, 4096)));
}

const percentage = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const nearTarget = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 3,
});
export function percent(n: number, expected: number) {
  if (expected === 0) return null;
  const ratio = n / expected;
  // A one-decimal display can put a missed seven-day target exactly on 99%.
  const format = Math.round(ratio * 1_000) === 990 ? nearTarget : percentage;
  return format.format(ratio);
}
