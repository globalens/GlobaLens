import { readFileSync } from "node:fs";
import { join } from "node:path";

import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from "parse5";

import { walk } from "./files.ts";

const marker = '<meta name="next-size-adjust" content=""/>';
const descriptiveNames = new Set(["theme-color", "color-scheme", "description"]);
type Element = DefaultTreeAdapterTypes.Element;

/** Check the export's packed spelling using attribute spans already identified by parse5. */
function packedStartTag(html: string, element: Element, suffixes: readonly string[], allowBoolean = true): boolean {
  const source = element.sourceCodeLocation;
  const startTag = source?.startTag;
  if (!startTag) return false;
  let expected = `<${element.tagName}`;
  for (const { name } of element.attrs) {
    const location = source.attrs?.[name];
    if (!location || !/^[\w:-]+$/.test(name)) return false;
    const raw = html.slice(location.startOffset, location.endOffset);
    const prefix = `${name}="`;
    const quoted = raw.startsWith(prefix) && raw.endsWith('"') &&
      !/["<>]/.test(raw.slice(prefix.length, -1));
    if (!quoted && (!allowBoolean || raw !== name)) return false;
    expected += ` ${raw}`;
  }
  const raw = html.slice(startTag.startOffset, startTag.endOffset);
  return suffixes.some((suffix) => raw === expected + suffix);
}

function isDescriptive(element: Element, raw: string): boolean {
  const names = element.attrs.map(({ name }) => name).join(" ");
  const firstValue = element.attrs[0]?.value;
  // The exact value spelling for the grouping attribute was part of the exporter contract.
  if (element.tagName === "meta" && names === "name content" && firstValue &&
      descriptiveNames.has(firstValue)) {
    return raw.startsWith(`<meta name="${firstValue}" content="`) && raw.endsWith('"/>');
  }
  return element.tagName === "link" && names === "rel href sizes type" &&
    raw.startsWith('<link rel="icon" href="') && raw.endsWith('"/>') &&
    element.attrs.every(({ name }) => raw.includes(` ${name}="`));
}

/**
 * React may emit Next's font marker on either side of the page's descriptive metadata.
 * Locate the head and its actual siblings with parse5. Move only the marker's original
 * bytes. Parser errors, unexpected head syntax, inline code or duplicate markers leave
 * the page untouched.
 */
export function canonicalFontMarker(html: string): string {
  let parseError = false;
  const document = parse(html, {
    sourceCodeLocationInfo: true,
    onParseError: () => { parseError = true; },
  });
  if (parseError) return html;
  const root = document.childNodes.find(defaultTreeAdapter.isElementNode);
  const head = root?.childNodes.find((node): node is Element =>
    defaultTreeAdapter.isElementNode(node) && node.tagName === "head");
  const rootStart = root?.sourceCodeLocation?.startTag;
  const headStart = head?.sourceCodeLocation?.startTag;
  const headEnd = head?.sourceCodeLocation?.endTag;
  if (!root || !head || !rootStart || !headStart || !headEnd ||
      html.slice(0, rootStart.startOffset) !== "<!DOCTYPE html>" ||
      !packedStartTag(html, root, [">"], false) || rootStart.endOffset !== headStart.startOffset ||
      html.slice(headStart.startOffset, headStart.endOffset) !== "<head>" ||
      html.slice(headEnd.startOffset, headEnd.endOffset) !== "</head>") return html;

  let position = headStart.endOffset;
  let metadataStart = position;
  let from = -1;
  let to = -1;
  for (const node of head.childNodes) {
    if (!defaultTreeAdapter.isElementNode(node)) return html;
    const location = node.sourceCodeLocation;
    const opening = location?.startTag;
    if (!location || !opening || opening.startOffset !== position) return html;
    const raw = html.slice(opening.startOffset, opening.endOffset);
    switch (node.tagName) {
      case "meta":
      case "link":
        if (opening.endOffset !== location.endOffset || !packedStartTag(html, node, [">", "/>"])) return html;
        break;
      case "title":
      case "script": {
        const closing = location.endTag;
        if (!closing || html.slice(closing.startOffset, closing.endOffset) !== `</${node.tagName}>`) return html;
        if (node.tagName === "title") {
          if (raw !== "<title>" || html.slice(opening.endOffset, closing.startOffset).includes("<")) return html;
        } else if (opening.endOffset !== closing.startOffset || !packedStartTag(html, node, [">"])) {
          return html;
        }
        break;
      }
      default:
        return html;
    }

    if (node.tagName === "meta" && node.attrs.some(({ name, value }) =>
      name === "name" && value === "next-size-adjust")) {
      if (raw !== marker || from !== -1) return html;
      from = position;
      to = metadataStart;
    } else if (node.tagName !== "title" && !isDescriptive(node, raw)) {
      metadataStart = location.endOffset;
    }
    position = location.endOffset;
  }
  if (position !== headEnd.startOffset || from === -1 || from === to) return html;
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
