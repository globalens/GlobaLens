import { boundedBody, readJson } from "./point-window-http";

export const CHARGES = ["node", "domain", "r2"] as const;
export const USAGE = ["storage_milli_gb_month", "class_a", "class_b"] as const;
const ONE_OFF = ["drill", "evaluation", "launch", "backfill"] as const;
export const FREE = { storage_milli_gb_month: 10000, class_a: 1000000, class_b: 10000000 } as const;
export const BUDGET_CENTS = 2000;

type Line = typeof CHARGES[number];
export type Usage = typeof USAGE[number];
type OneOff = typeof ONE_OFF[number];

export interface CostReport {
  month: string;
  through: string | null;
  ledgerThrough: string;
  charges_cents: Record<Line, number | null>;
  usage: Record<Usage, number | null>;
  oneOff: Partial<Record<OneOff, number>>;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid cost object");
  return value as Record<string, unknown>;
}

function number(value: unknown, signed: boolean): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Math.abs(value) > 1e12 || (!signed && value < 0))
    throw Error("Invalid cost quantity");
  return value;
}

function columns<K extends string>(source: unknown, keys: readonly K[], signed: boolean): Record<K, number | null> {
  const data = object(source);
  return Object.fromEntries(keys.map(key => [key, data[key] === null ? null : number(data[key], signed)])) as Record<K, number | null>;
}

function day(value: unknown, month: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 7) !== month)
    throw Error("Invalid report date");
  const stamp = Date.parse(value);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) throw Error("Invalid report day");
  return value;
}

export function parseCost(value: unknown): CostReport {
  const data = object(value);
  const month = data["month"];
  if (data["v"] !== 1 || typeof month !== "string") throw Error("Invalid cost version or month");
  const ledgerThrough = day(data["ledger_through"], month);
  const through = data["through"] === null ? null : day(data["through"], month);
  const charges_cents = columns(data["charges_cents"], CHARGES, true);
  const usage = columns(data["usage"], USAGE, false);
  if (through === null ? [...Object.values(charges_cents), ...Object.values(usage)].some(n => n !== null) : through > ledgerThrough)
    throw Error("Inconsistent evidence cutoff");
  const oneOff: CostReport["oneOff"] = {};
  for (const [name, n] of Object.entries(object(data["one_off_cents"]))) {
    const key = ONE_OFF.find(key => key === name);
    if (!key) throw Error("Invalid one-off category");
    oneOff[key] = number(n, true);
  }
  return { month, through, ledgerThrough, charges_cents, usage, oneOff };
}

export async function fetchCost(base: string, signal: AbortSignal): Promise<CostReport> {
  const response = await fetch(new URL("cost.json", base), { signal, credentials: "omit", redirect: "error", cache: "no-store" });
  return parseCost(readJson(await boundedBody(response, 4096)));
}

export function spend(lines: CostReport["charges_cents"]) {
  const values = Object.values(lines).filter(n => n !== null);
  return { cents: values.length ? values.reduce((a, b) => a + b, 0) : null, complete: values.length === CHARGES.length };
}

export function quotaState(n: number | null, cap: number) {
  if (n === null) return "pending";
  if (n >= cap) return "cap";
  return n * 5 >= cap * 4 ? "warning" : "below";
}

export function isCurrent(report: CostReport, now: number): boolean {
  const today = new Date(now).toISOString().slice(0, 10);
  const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
  return report.month === today.slice(0, 7) && report.through !== null &&
    report.through >= yesterday && report.through <= today && report.ledgerThrough <= today;
}
