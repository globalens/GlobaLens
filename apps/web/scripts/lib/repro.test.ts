import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { canonicalFontMarker, exportDifferences } from "./repro.ts";

const marker = '<meta name="next-size-adjust" content=""/>';
const descriptive = [
  '<meta name="theme-color" content="#030509"/>',
  '<meta name="color-scheme" content="dark"/>',
  "<title>News</title>",
  '<meta name="description" content="Local &amp; global"/>',
  '<link rel="icon" href="/icon.svg?v=1" sizes="any" type="image/svg+xml"/>',
].join("");
const preload = '<link rel="preload" href="/app.css" as="style"/>';
const policy = '<meta http-equiv="Content-Security-Policy" content="script-src &apos;self&apos;"/>';
const script = '<script src="/app.js" async=""></script>';
const page = (head: string, body = "") => '<!DOCTYPE html><html lang="en"><head>' + head + '</head><body>' + body + '</body></html>';

test("both observed font marker positions yield the same bytes around the page metadata", () => {
  const body = '<script>self.__next_f.push([1,"payload"])</script>';
  const first = page(policy + script + preload + marker + descriptive + script, body);
  const last = page(policy + script + preload + descriptive + marker + script, body);
  expect(canonicalFontMarker(first)).toBe(first);
  expect(canonicalFontMarker(last)).toBe(first);
  expect(canonicalFontMarker(canonicalFontMarker(last))).toBe(first);
});

test("the font marker cannot cross a policy, a resource, or executable content", () => {
  for (const barrier of [policy, preload, script, '<meta http-equiv="refresh" content="10"/>']) {
    expect(canonicalFontMarker(page(marker + barrier + descriptive)))
      .not.toBe(canonicalFontMarker(page(barrier + descriptive + marker)));
  }
  const inline = '<script>const tag = \'' + marker + '\';</script>';
  for (const head of [inline, '<!--' + marker + '-->', '<template>' + marker + '</template>',
    '<meta name="description" content=\'' + marker + '\'/>', marker + descriptive + marker,
    descriptive + marker.replace('content=""', 'content="changed"')]) {
    expect(canonicalFontMarker(page(head, marker))).toBe(page(head, marker));
  }
  expect(canonicalFontMarker(page(descriptive, marker))).toBe(page(descriptive, marker));
});

test("nonstandard or ambiguous head markup remains byte-for-byte unchanged", () => {
  const otherMarker = '<meta content="" name="next-size-adjust"/>';
  const heads = [
    descriptive + "<!-- exported metadata -->" + marker,
    descriptive + "<template><title>Preview</title></template>" + marker,
    descriptive + "<script>console.log('preview');</script>" + marker,
    descriptive + '<link href="/font.woff2"  rel="preload"/>' + marker,
    descriptive + '<meta name="description" content="One" content="Two"/>' + marker,
    descriptive + otherMarker + marker,
  ];
  for (const head of heads) expect(canonicalFontMarker(page(head))).toBe(page(head));

  const entityTitle = "<title>News &amp; weather</title>";
  expect(canonicalFontMarker(page(preload + entityTitle + marker))).toBe(page(preload + marker + entityTitle));
});

test("the release comparison rejects every changed byte, novel file and removed file", () => {
  const root = mkdtempSync(join(tmpdir(), "globalens-repro-test-"));
  const a = join(root, "first");
  const b = join(root, "second");
  try {
    mkdirSync(a);
    mkdirSync(b);
    const cases: [string, string | Buffer, string | Buffer][] = [
      ["index.html", page(policy, "<main>Current</main>"), page(policy, "<main>Changed</main>")],
      ["404.html", page(policy), page(policy.replace("script-src", "default-src"))],
      ["cost.html", page("", "<script>first()</script>"), page("", "<script>other()</script>")],
      ["index.txt", '1:["segment","a"]', '1:["segment","b"]'],
      ["robots.txt", "Disallow: /private", "Allow: /private"],
      ["_headers", "X-Frame-Options: DENY", "X-Frame-Options: ALLOW"],
      ["asset", Buffer.from([0xfe]), Buffer.from([0xff])],
    ];
    for (const [name, first] of cases) {
      writeFileSync(join(a, name), first);
      writeFileSync(join(b, name), first);
    }
    expect(exportDifferences(a, b)).toEqual([]);
    for (const [name, first, second] of cases) {
      writeFileSync(join(b, name), second);
      expect(exportDifferences(a, b)).toEqual([name + " differs"]);
      writeFileSync(join(b, name), first);
    }
    writeFileSync(join(b, "new.txt"), "");
    expect(exportDifferences(a, b)).toEqual(["new.txt is in only one build"]);
    rmSync(join(b, "new.txt"));
    rmSync(join(b, "index.html"));
    expect(exportDifferences(a, b)).toEqual(["index.html is in only one build"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
