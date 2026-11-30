# ADR-0031 · Parse exported HTML before hashing script text

Status: proposed · 2026-11-30 · Phase 1, static shell

## Context

The build step in ADR-0006 hashes the inline scripts in each Next.js static export. The CSP hash must cover the text the browser receives after parsing the document. Code scanning identified a script-tag regular expression in the original helper. HTML parsing also determines whether markup inside a comment, text area or template belongs to the active document. [HTML parsing rules](https://html.spec.whatwg.org/multipage/parsing.html)

## Options and decision

Use parse5 8.1.1 as an exactly pinned development dependency of the web workspace. It implements the HTML parsing rules in Node. The build helper walks script elements and reads their text nodes, preserving raw script characters and the parser’s newline normalization. The existing script type and source checks still select which scripts need a hash. [parse5](https://parse5.js.org/)

The previous string scan is smaller but needs to reproduce HTML tokenization. A browser process for each post-export invocation adds a browser binary to the build. Next bundles an HTML utility for its own use, but its private import path has no compatibility contract for the app. A directly declared parser keeps the build reproducible through the project lockfile.

## Evidence and consequences

The build tests use inert markup, a quoted attribute, JSON data, raw script characters and line endings. An independent Chromium read matched each script’s text and CSP hash in the original exports. A rebuild with the same commit ID produced byte-identical output. The browser suite applies the generated CSP during navigation. The parser runs in the post-export and verification tools. Visitors download the same application assets. Review this dependency when the framework can supply the browser-equivalent inline texts through a supported export API.
