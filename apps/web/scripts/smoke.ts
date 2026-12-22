// Check a deployed site from outside, as a visitor would reach it.
//
//   node scripts/smoke.ts --site https://globalens.<account>.workers.dev [--commit SHA] [--wait 180]
//
// The hosts and the saved day come from site.config.json, as they were for the build. A new
// address takes a while to answer everywhere, so it tries again until --wait seconds have passed.
//
// It ends with 1 when the site is at fault, and with 3 when the site is sound and only its news is
// old: site.yml puts the version before back up for the first and not for the second.
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { dataPlaneBase } from "../src/data/base.ts";
import { connectSources, readSiteConfig } from "./lib/site.ts";
import { smoke, type Check } from "./lib/smoke.ts";

const { values } = parseArgs({
  options: {
    site: { type: "string" },
    commit: { type: "string" },
    wait: { type: "string", default: "180" },
    "max-age-minutes": { type: "string", default: "90" },
  },
});
const site = new URL(values.site ?? "").origin;
const config = readSiteConfig();
const deadline = Date.now() + Number(values.wait) * 1000;

const siteFault = (list: Check[]) => list.some((check) => check.problem !== null && !check.news);

let checks: Check[];
for (;;) {
  checks = await smoke({
    site,
    data: dataPlaneBase(new URL(site), config),
    connect: connectSources(config),
    commit: values.commit,
    savedDay: config.savedDay,
    maxAgeMinutes: Number(values["max-age-minutes"]),
  });
  if (!siteFault(checks) || Date.now() >= deadline) break;
  await sleep(10_000);
}

const lines = checks.map(({ name, problem }) => (problem === null ? `- ok: ${name}` : `- **failed**: ${name}: ${problem}`));
console.log(lines.join("\n"));
const summary = process.env["GITHUB_STEP_SUMMARY"];
if (summary) appendFileSync(summary, `### Checks on ${site}\n\n${lines.join("\n")}\n`);
if (siteFault(checks)) process.exit(1);
if (checks.some((check) => check.problem !== null)) process.exit(3);
