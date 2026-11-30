import { readFileSync } from "node:fs";
import { join } from "node:path";

import { walk } from "./files.ts";

const marker = '<meta name="next-size-adjust" content=""/>';
const descriptiveMeta = /^<meta name="(?:theme-color|color-scheme|description)" content="[^"<>]*"\/>$/;
const icon = /^<link rel="icon" href="[^"<>]*" sizes="[^"<>]*" type="[^"<>]*"\/>$/;

/**
 * React may emit Next's font marker on either side of the page's descriptive metadata.
 * Place it first among those siblings. Parse only the simple, minified head our exporter
 * emits. Unknown syntax, raw inline code or duplicate markers leave the page untouched.
 */
export function canonicalFontMarker(html: string): string {
  const start = /^<!DOCTYPE html><html(?: [\w:-]+="[^"<>]*")*><head>/.exec(html);
  if (!start) return html;
  const tag = /<(meta|link|script|title)(?: [\w:-]+(?:="[^"<>]*")?)*\/?>/y;
  let position = start[0].length;
  let metadataStart = position;
  let from = -1;
  let to = -1;
  while (!html.startsWith("</head>", position)) {
    tag.lastIndex = position;
    const opening = tag.exec(html);
    if (!opening) return html;
    const raw = opening[0];
    let end = tag.lastIndex;
    if (opening[1] === "script") {
      if (raw.endsWith("/>") || !html.startsWith("</script>", end)) return html;
      end += "</script>".length;
    } else if (opening[1] === "title") {
      const next = html.indexOf("<", end);
      if (raw !== "<title>" || next < 0 || !html.startsWith("</title>", next)) return html;
      end = next + "</title>".length;
    }
    if (raw === marker) {
      if (from !== -1) return html;
      from = position;
      to = metadataStart;
    } else if (raw !== "<title>" && !descriptiveMeta.test(raw) && !icon.test(raw)) {
      metadataStart = end;
    }
    position = end;
  }
  if (from === -1 || from === to) return html;
  return html.slice(0, to) + marker + html.slice(to, from) + html.slice(from + marker.length);
}

/** Compare final artifacts as bytes, including every HTML, Flight and static text file. */
export function exportDifferences(first: string, second: string): string[] {
  const a = new Set(walk(first));
  const b = new Set(walk(second));
  const problems: string[] = [];
  for (const file of [...new Set([...a, ...b])].sort()) {
    if (!a.has(file) || !b.has(file)) problems.push(file + " is in only one build");
    else if (!readFileSync(join(first, file)).equals(readFileSync(join(second, file)))) {
      problems.push(file + " differs");
    }
  }
  return problems;
}
