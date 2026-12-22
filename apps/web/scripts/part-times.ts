// Rewrites e2e/part-times.json, which balances the browser suite's parts, from one green run:
//
//   gh run view <run-id> --log | node apps/web/scripts/part-times.ts
import { writeFileSync } from "node:fs";
import { text } from "node:stream/consumers";

import { timesFromLog } from "./lib/parts.ts";

const times = timesFromLog(await text(process.stdin));
const count = Object.keys(times).length;
if (count === 0) throw new Error("no test lines in this log: pass the log of a run that ran the browser suite");
writeFileSync(new URL("../e2e/part-times.json", import.meta.url), `${JSON.stringify(times, null, 2)}\n`);
console.log(`${count} file runs, ${Math.round(Object.values(times).reduce((a, b) => a + b, 0))} s in all.`);
