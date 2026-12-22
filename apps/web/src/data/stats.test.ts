import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseStats, percent } from "./stats";

const fixture = (name = "operations.json") =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../../tests/fixtures/stats/${name}`,
        import.meta.url,
      ),
      "utf8",
    ),
  );

describe("the closed-window operations report", () => {
  it("reads the producer fixture and keeps a measured zero apart from missing evidence", () => {
    const report = parseStats(fixture());
    expect(
      percent(report.streams.english.grid_30m, report.streams.english.expected),
    ).toBe("33.3%");
    expect(percent(665, 672)).toBe("98.958%");
    expect(percent(598, 604)).toBe("99.007%");
    expect(percent(593, 599)).toBe("98.998%");
    expect(percent(99, 100)).toBe("99%");
    expect(percent(0, 4)).toBe("0%");
    expect(percent(0, 0)).toBeNull();
    expect(report.streams.translated.observed_p50_s).toBeNull();
  });

  it("distinguishes earlier reports from explicit full-grid counts, including zero", () => {
    const archived = parseStats(fixture("operations-v1-legacy.json"));
    expect(archived.streams.english.ledger_30m).toBeNull();
    expect(archived.set_aside).toBeNull();
    expect(parseStats(fixture()).set_aside).toEqual({ now: 1, repaired_7d: 2 });
    expect(parseStats(fixture()).streams.translated.ledger_30m).toBe(0);
    const overlap = fixture();
    overlap.streams.english.ledger_30m = 2;
    expect(parseStats(overlap).streams.english.ledger_30m).toBe(2);
  });

  it("accepts an all-gap grid and an unmeasured publisher", () => {
    const report = fixture();
    Object.assign(report.streams.translated, { expected: 0, known_gaps: 4 });
    Object.assign(report.publisher, {
      measured_passes: 0,
      puts: null,
      bytes: null,
    });
    expect(parseStats(report).publisher.puts).toBeNull();
  });

  it("retains recorded zero-byte and zero-second measurements", () => {
    const input = fixture();
    Object.assign(input.publisher, { puts: 0, bytes: 0 });
    Object.assign(input.streams.english, { observed_p50_s: 0, observed_p95_s: 0 });
    const report = parseStats(input);
    expect(report.publisher.puts).toBe(0);
    expect(report.publisher.bytes).toBe(0);
    expect(report.streams.english.observed_p50_s).toBe(0);
  });

  it.each([
    (r: ReturnType<typeof fixture>) => { delete r.streams.english.ledger_30m; },
    (r: ReturnType<typeof fixture>) => { r.streams.english.ledger_30m = null; },
    (r: ReturnType<typeof fixture>) => { r.streams.english.ledger_30m = 3; },
    (r: ReturnType<typeof fixture>) => {
      r.v = 2;
    },
    (r: ReturnType<typeof fixture>) => {
      r.end = r.start;
    },
    (r: ReturnType<typeof fixture>) => {
      r.generated_at = r.end;
    },
    (r: ReturnType<typeof fixture>) => {
      r.start = "2026-02-30T00:00:00Z";
    },
    (r: ReturnType<typeof fixture>) => {
      r.streams.english.published = 4;
    },
    (r: ReturnType<typeof fixture>) => {
      r.streams.english.observed_p95_s = null;
    },
    (r: ReturnType<typeof fixture>) => {
      r.publisher.puts = -1;
    },
    (r: ReturnType<typeof fixture>) => {
      r.publisher.measured_passes = 0;
    },
  ])("rejects inconsistent dates, counts and availability", (mutate) => {
    const report = fixture();
    mutate(report);
    expect(() => parseStats(report)).toThrow();
  });
});
