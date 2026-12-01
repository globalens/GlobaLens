// A self-contained synthetic map and empty feed for browser checks of the static export.
// For private replays, supply the pinned local store directly to scripts/serve.ts.
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PINS } from "@globalens/basemap";
import { serve } from "../scripts/serve.ts";

const data = await mkdtemp(join(tmpdir(), "globalens-map-test-"));
await cp(new URL("./fixtures/lens-feed/", import.meta.url), data, {recursive: true});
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
