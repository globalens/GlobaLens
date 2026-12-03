// Preview the three layouts against an existing built reader and a local data plane.
// No fixture contents are copied. Every HTTP listener binds to the loopback address.
import { mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../../apps/web/scripts/serve.ts";

const plane = process.argv[2];
if (!plane) throw new Error("Pass a directory containing now.json, live/, basemap/ and geo/.");
const base = fileURLToPath(new URL("../../apps/web/out/", import.meta.url));
const editions = ["atlas", "observatory", "front-page"];
for (const [index, name] of editions.entries()) {
  const root = mkdtempSync(join(tmpdir(), "globalens-reader-"));
  for (const file of readdirSync(base)) {
    if (file !== "index.html") symlinkSync(join(base, file), join(root, file));
  }
  let html = readFileSync(join(base, "index.html"), "utf8");
  if (index !== 0) {
    symlinkSync(fileURLToPath(new URL(name + ".css", import.meta.url)), join(root,"edition.css"));
    html = html.replace("</head>", '<link rel="stylesheet" href="/edition.css"></head>');
  }
  writeFileSync(join(root, "index.html"), html);
  const port = Number(process.argv[3] ?? 4641) + index;
  serve({root, data: resolve(plane), port});
  console.log(name, "http://127.0.0.1:" + port + "/");
}
