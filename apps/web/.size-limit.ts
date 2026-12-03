// Bundle budgets (master plan §4 "Design-system tooling"; ADR-0019): the initial route is at most
// 200 kB gzipped. The globe chunk (at most 800 kB, loaded after the SVG paint) gets its own entry
// with task 13. Fonts are reported by scripts/check-export.ts, not budgeted (plan §11).
//
// The files are the ones out/index.html loads: its scripts, its script preloads and its
// stylesheets. A nomodule script is left out: browsers that run modules never fetch it.
import { readFileSync, readdirSync } from "node:fs";

const html = readFileSync(new URL("./out/index.html", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="(\/_next\/[^"]+)"[^>]*>/g)]
  .filter((match) => !/\snomodule\b/i.test(match[0]))
  .map((match) => match[1]);
const preloads = [...html.matchAll(/<link\b[^>]*\brel="(?:preload|modulepreload)"[^>]*\bhref="(\/_next\/[^"]+\.(?:js|css))"/g)].map(
  (match) => match[1],
);
const styles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/_next\/[^"]+)"/g)].map((match) => match[1]);
const files = [...new Set([...scripts, ...preloads, ...styles])].map((path) => `out${path}`);

if (files.length === 0) throw new Error(".size-limit.ts: out/index.html loads no files; build first");

// Budget every remaining route chunk, together with the first-party MapLibre worker.
// This slightly overcounts unrelated lazy routes and makes the check insensitive to chunk names.
const chunks = readdirSync(new URL("./out/_next/static/chunks/", import.meta.url))
  .filter(name => /\.(js|css)$/.test(name))
  .map(name => "out/_next/static/chunks/" + name)
  .filter(path => !files.includes(path) && !html.includes(path.slice(3)));
const workers = readdirSync(new URL("./out/globe/", import.meta.url)).filter(name => /^worker-.*\.js$/.test(name));
if (!chunks.length || workers.length !== 1) throw new Error("Deferred globe assets missing");

export default [
  { name: "initial route", path: files, gzip: true, limit: "200 kB" },
  { name: "deferred globe, data readers and worker", path: [...chunks, ...workers.map(name => "out/globe/" + name)],
    gzip: true, limit: "800 kB" },
];
