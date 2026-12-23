// With --shard=i/n, runs part i of n, balanced by the times in part-times.json instead of by
// Playwright's count of tests (scripts/lib/parts.ts). Without --shard it does nothing.
// Refresh the times from one green run on GitHub (scripts/part-times.ts).
import { readFileSync } from "node:fs";

import type { FullConfig, Reporter, Suite, TestRun } from "@playwright/test/reporter";

import { partsOf, seconds } from "../scripts/lib/parts.ts";

export default class PartsReporter implements Reporter {
  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }) {
    const shard = config.shard;
    if (!shard) return;
    const times = JSON.parse(readFileSync(new URL("./part-times.json", import.meta.url), "utf8")) as Record<string, number>;
    const units = suite.suites.flatMap(project =>
      project.suites.map(file => ({ key: `${project.title} ${file.title}`, tests: file.allTests().length, file })),
    );
    const parts = partsOf(units, times, shard.total);
    testRun.skipSharding();
    for (const unit of units) if (parts.get(unit.key) !== shard.current) testRun.exclude(unit.file);

    // To stderr: with --list, stdout is the list itself.
    const mine = units.filter(unit => parts.get(unit.key) === shard.current);
    const expected = Math.round(mine.reduce((sum, unit) => sum + seconds(unit, times), 0));
    const untimed = mine.filter(unit => times[unit.key] === undefined).map(unit => unit.key);
    console.error(
      `Part ${shard.current} of ${shard.total}: ${mine.length} of ${units.length} file runs, about ${expected} s by the recorded times.` +
        (untimed.length ? ` No recorded time yet: ${untimed.join(", ")}.` : ""),
    );
  }

  printsToStdio() {
    return false;
  }
}
