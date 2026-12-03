// Clean-build twice using the same package command as web:build and compare every exported byte.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { exportDifferences } from "./lib/repro.ts";

const app = fileURLToPath(new URL("../", import.meta.url));
const out = join(app, "out");

function build(): void {
  rmSync(join(app, ".next"), { recursive: true, force: true });
  rmSync(out, { recursive: true, force: true });
  execFileSync("pnpm", ["run", "build"], { cwd: app, stdio: ["ignore", "ignore", "inherit"] });
}

const first = mkdtempSync(join(tmpdir(), "globalens-export-"));
try {
  build();
  cpSync(out, first, { recursive: true });
  build();
  const problems = exportDifferences(first, out);
  if (problems.length) {
    for (const problem of problems) console.error("check-repro: " + problem);
    process.exitCode = 1;
  } else {
    console.log("check-repro: both clean exports contain identical files and bytes");
  }
} finally {
  rmSync(first, { recursive: true, force: true });
}
