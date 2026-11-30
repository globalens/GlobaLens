import { describe, expect, it } from "vitest";
import { parseCost, quotaState, spend, isCurrent } from "./cost";

const report = {
  v: 1, month: "2026-11", through: "2026-11-29", ledger_through: "2026-11-30",
  charges_cents: { node: 535, domain: 0, r2: null },
  usage: { class_a: 800000, class_b: 0, storage_milli_gb_month: 1500 },
  one_off_cents: { drill: 76 },
};

describe("public cost report", () => {
  it("separates missing lines, measured zero and one-offs", () => {
    const data = parseCost(report);
    expect(spend(data.charges_cents)).toEqual({ cents: 535, complete: false });
    expect(spend({ node: null, domain: null, r2: null }).cents).toBeNull();
    expect(spend({ node: 0, domain: 0, r2: 0 })).toEqual({ cents: 0, complete: true });
  });
  it("checks exact thresholds before formatting", () => {
    expect([799999, 800000, 999999, 1000000, null].map(n => quotaState(n, 1000000)))
      .toEqual(["below", "warning", "warning", "cap", "pending"]);
  });
  it("dates evidence in UTC, including at month end", () => {
    expect(isCurrent(parseCost(report), Date.UTC(2026, 10, 30))).toBe(true);
    expect(isCurrent(parseCost(report), Date.UTC(2026, 11, 1))).toBe(false);
  });
  it("rejects missing fields, invalid cutoffs and unsafe counts", () => {
    for (const bad of [{ month: "2026-15" }, { through: "2026-10-02" }, { through: null },
      { through: "2026-11-31" }, { usage: { ...report.usage, class_a: true } },
      { charges_cents: { node: 100 } }, { one_off_cents: { private: 1 } }])
      expect(() => parseCost({ ...report, ...bad })).toThrow();
  });
});
