// publish.sh against a stand-in for the storage: a folder behind fake `aws` and `curl`.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Each case starts a few dozen small processes, which a busy machine takes its time over.
vi.setConfig({ testTimeout: 30_000 });

const script = fileURLToPath(new URL("./publish.sh", import.meta.url));
let root = "";
const bodies = { basemap: Buffer.from(`PMTiles\x03 base ${"b".repeat(300)}`), geo: Buffer.from(`PMTiles\x03 geo ${"g".repeat(300)}`) };
const keys: string[] = [];

const AWS = `#!/bin/bash
echo "$*" >> "$STORE/calls"
while (($#)); do case "$1" in --key) key=$2;; --body) body=$2;; esac; shift; done
[ -z "$DENIED" ] || { echo "AccessDenied" >&2; exit 254; }
[ ! -e "$STORE/$key" ] || { echo "An error occurred (PreconditionFailed)" >&2; exit 254; }
mkdir -p "$(dirname "$STORE/$key")"; cp "$body" "$STORE/$key"
`;
const CURL = `#!/bin/bash
range=; code=200
while (($#)); do case "$1" in --output) out=$2; shift;; --range) range=1; shift;; https://*) url=$1;; esac; shift; done
file="$STORE/\${url#https://cdn.example/}"
if [ -n "$range" ] && [ -z "$NO_RANGES" ]; then head -c 127 "$file" > "$out"; code=206; else cp "$file" "$out"; fi
[ -z "$range" ] || printf %s "$code"
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "globalens-publish-"));
  for (const folder of ["bin", "store", "cdn/basemap", "cdn/geo"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "bin/aws"), AWS, { mode: 0o755 });
  writeFileSync(join(root, "bin/curl"), CURL, { mode: 0o755 });
  writeFileSync(join(root, "store/calls"), "");
  // macOS has no sha256sum; the runner does.
  writeFileSync(join(root, "bin/sha256sum"), '#!/bin/bash\nopenssl dgst -sha256 -r "$1"\n', { mode: 0o755 });
  keys.length = 0;
  for (const [folder, body] of Object.entries(bodies)) {
    const key = `${folder}/${createHash("sha256").update(body).digest("hex").slice(0, 32)}.pmtiles`;
    writeFileSync(join(root, "cdn", key), body);
    keys.push(key);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function publish(env: Record<string, string> = {}) {
  const done = spawnSync("bash", [script, join(root, "cdn"), "https://cdn.example/"], {
    encoding: "utf8",
    env: { PATH: `${join(root, "bin")}:/usr/bin:/bin`, STORE: join(root, "store"), R2_ENDPOINT: "https://r2.example", ...env },
  });
  return { status: done.status, text: done.stdout + done.stderr };
}

test("both files go up under their hash, and never over one that is there", () => {
  const first = publish();
  expect(first).toEqual({ status: 0, text: keys.map((key) => `uploaded ${key}\n`).join("") });
  for (const call of readFileSync(join(root, "store/calls"), "utf8").trim().split("\n")) {
    expect(call).toContain("--if-none-match *");
    expect(call).toContain("--bucket globalens-cdn");
    expect(call).toContain("immutable");
  }
  expect(publish()).toEqual({ status: 0, text: keys.map((key) => `${key} is there already\n`).join("") });
});

test("a file that is not named after its content never leaves", () => {
  writeFileSync(join(root, "cdn", keys[0] ?? ""), "something else");
  expect(publish()).toMatchObject({ status: 1, text: expect.stringContaining("not named after its content") });
  expect(readFileSync(join(root, "store/calls"), "utf8")).toBe("");
});

test("a damaged file already under that name stops it", () => {
  mkdirSync(join(root, "store/basemap"));
  writeFileSync(join(root, "store", keys[0] ?? ""), "damaged");
  expect(publish()).toMatchObject({ status: 1, text: expect.stringContaining("is not the file that was built") });
});

test.each([
  ["a refused key", { DENIED: "1" }, "AccessDenied"],
  ["a host without ranges", { NO_RANGES: "1" }, "byte range (status 200)"],
])("%s stops it", (_, env: Record<string, string>, message) => {
  expect(publish(env)).toMatchObject({ status: 1, text: expect.stringContaining(message) });
});

test("a missing file stops it", () => {
  rmSync(join(root, "cdn", keys[1] ?? ""));
  expect(publish().status).toBe(1);
});
