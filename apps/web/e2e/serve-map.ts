// A self-contained synthetic map and empty feed for browser checks of the static export.
// For private replays, supply the pinned local store directly to scripts/serve.ts.
import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PINS } from "@globalens/basemap";
import { serve } from "../scripts/serve.ts";

const data = await mkdtemp(join(tmpdir(), "globalens-map-test-"));
await cp(new URL("./fixtures/lens-feed/", import.meta.url), data, {recursive: true});
execFileSync("uv", ["run", "--no-sync", "python", "-m", "apps.jobs.reader.search",
  fileURLToPath(new URL("./fixtures/lens-feed/",import.meta.url)), data],
  {cwd:fileURLToPath(new URL("../../../",import.meta.url))});
// Tests that select the multilingual synthetic pointer fetch its immutable shards here.
await cp(new URL("./fixtures/reader-scripts/live/", import.meta.url), join(data, "live"), {recursive: true});
// The script-conflict pointer (a title whose script contradicts its language tag) reads from the same place.
await cp(new URL("./fixtures/script-conflict/live/", import.meta.url), join(data, "live"), {recursive: true});
// A 33,000-row synthetic window, generated for each run rather than committed, takes the Lens
// readout's worker path. Its tests select data/dense-window/now.json.
execFileSync("uv", ["run", "--no-sync", "python", "apps/web/e2e/fixtures/dense-window/generate.py", data],
  {cwd:fileURLToPath(new URL("../../../",import.meta.url))});
// Sixty headlines and the update that arrives while someone reads them: moving-list/{first,next}.json.
execFileSync("uv", ["run", "--no-sync", "python", "apps/web/e2e/fixtures/moving-list/generate.py", data],
  {cwd:fileURLToPath(new URL("../../../",import.meta.url))});
await cp(new URL("../../../tests/fixtures/stats/operations.json", import.meta.url), join(data, "stats.json"));
// Both public routes consume bytes from the normal report command through the real local origin.
execFileSync("uv", ["run", "--no-sync", "python", "-m", "apps.jobs.cost.report",
  "--evidence", "tests/fixtures/cost/evidence.json", "--ledger", "tests/fixtures/cost/one-offs.json",
  "--day", "2026-11-30", "--output", join(data, "cost.json")],
  { cwd: fileURLToPath(new URL("../../../", import.meta.url)) });
for (const pin of [PINS.basemap, PINS.geo]) {
  const destination = join(data, pin.key);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(new URL("./fixtures/map.pmtiles", import.meta.url), destination);
}
for (const seq of [1, 3, 412]) {
  const directory = join(data, "live/dt=2026-11-14/manifest");
  await mkdir(directory, {recursive: true});
  await writeFile(join(directory, seq.toString(16).padStart(32, "0") + ".json"),
    JSON.stringify({v:1, seq, open:[], hour:null}));
}
const server = serve({ root: fileURLToPath(new URL("../out/", import.meta.url)), data, port: Number(process.argv[2]) });
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.close();
    void rm(data, {recursive: true, force: true});
  });
}
