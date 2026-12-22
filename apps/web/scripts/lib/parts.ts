// Which browser tests each CI machine runs (ADR-0011, "The browser suite runs in parts").
//
// A unit is one spec file in one project: its tests stay together and keep their order. Units
// are dealt out by recorded time, longest first, each to the part with the least time so far.
// Every unit of the list it is given goes to exactly one part, so a stale or missing time can
// make the parts uneven but can never drop a test.

export type Unit = { key: string; tests: number };

// For a file that has no recorded time yet. About the suite's average on GitHub's runners.
const SECONDS_PER_TEST = 3;

export function seconds(unit: Unit, times: Record<string, number>): number {
  return times[unit.key] ?? unit.tests * SECONDS_PER_TEST;
}

/** The part, 1 to `total`, of every unit. */
export function partsOf(units: Unit[], times: Record<string, number>, total: number): Map<string, number> {
  const byName = (a: Unit, b: Unit) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const longestFirst = [...units].sort((a, b) => seconds(b, times) - seconds(a, times) || byName(a, b));
  const load = new Array<number>(total).fill(0);
  const parts = new Map<string, number>();
  for (const unit of longestFirst) {
    const lightest = load.indexOf(Math.min(...load));
    load[lightest] = (load[lightest] ?? 0) + seconds(unit, times);
    parts.set(unit.key, lightest + 1);
  }
  return parts;
}

// A test's line from Playwright's list reporter, as `gh run view --log` shows it. A skipped one
// ("-") has no time.
const LINE = /([✓✘-])\s+\d+ \[([^\]]+)\] › e2e\/(\S+?\.spec\.ts):\d+:\d+ › .*?(?:\((\d+(?:\.\d+)?)(ms|s|m)\))?\s*$/;
const UNIT_SECONDS = { ms: 0.001, s: 1, m: 60 };

/** Seconds per unit, read from the log of one run of the whole suite. */
export function timesFromLog(log: string): Record<string, number> {
  const times = new Map<string, number>();
  for (const line of log.split("\n")) {
    const found = LINE.exec(line);
    if (!found) continue;
    const [, mark, project, file, amount, unit] = found;
    const key = `${project} ${file}`;
    const ran = mark === "-" || !amount ? 0 : Number(amount) * UNIT_SECONDS[unit as keyof typeof UNIT_SECONDS];
    times.set(key, (times.get(key) ?? 0) + ran);
  }
  return Object.fromEntries([...times].sort().map(([key, value]) => [key, Math.round(value * 10) / 10]));
}
