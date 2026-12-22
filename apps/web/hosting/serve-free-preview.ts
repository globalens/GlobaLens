// The free preview in Cloudflare's local runtime, on invented data: the checked export, the
// synthetic day of e2e/fixtures/lens-feed, and two files of the pinned maps' names and sizes.
//
//   node hosting/serve-free-preview.ts PORT
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PINS } from "@globalens/basemap";
import { assemble } from "../free-preview/assemble.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const root = mkdtempSync(join(tmpdir(), "globalens-free-preview-"));
const edition = join(root, "edition");
const fixture = here("../e2e/fixtures/lens-feed/");
cpSync(join(fixture, "live"), join(edition, "live"), { recursive: true });
cpSync(join(fixture, "now.json"), join(edition, "now.json"));
const maps = [PINS.basemap, PINS.geo].map((pin) => {
  const body = Buffer.alloc(pin.bytes, "globalens");
  body.write("PMTiles\u0003");
  mkdirSync(dirname(join(edition, pin.key)), { recursive: true });
  writeFileSync(join(edition, pin.key), body);
  return { ...pin, sha256: createHash("sha256").update(body).digest("hex") };
});
const stamps = Object.values(JSON.parse(readFileSync(join(fixture, "now.json"), "utf8")).streams as Record<string, { stamp: string } | null>);
const day = stamps.flatMap((stream) => (stream ? [stream.stamp.slice(0, 10)] : [])).sort().at(-1) ?? "";
assemble({ site: here("../out/"), edition, out: join(root, "dist"), day, maps });

const server = spawn(
  "wrangler",
  ["dev", "--config", "free-preview/wrangler.json", "--assets", join(root, "dist"), "--local", "--ip", "127.0.0.1", "--port", process.argv[2] ?? "4380",
    "--inspector-port", "0", "--no-tunnel", "--no-live-reload", "--no-show-interactive-dev-session"],
  { cwd: here("../"), stdio: "inherit" },
);
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => server.kill(signal));
server.once("exit", (code) => {
  rmSync(root, { recursive: true, force: true });
  process.exit(code ?? 0);
});
