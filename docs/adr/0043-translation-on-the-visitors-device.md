# ADR-0043 · Let the visitor's own browser translate a headline

Status: proposed · 21 December 2026 · Phase 2 reader

## Context

ADR-0034 prepares English lines ahead of time, and shows one only where a publisher's policy and an adequacy check allow it. Many headlines therefore arrive with no English line. A reader who cannot read the original has nothing to go on. The implementation plan asks for a translation made on the visitor's device, one choice for every headline, and nothing sent to a third party.

## Prior

We expected the browser's built-in translator to be in desktop Chrome only, to need one download for each language, and to be quick after that. We expected several languages to be obtainable from one click.

## Options considered

- **The browser's Translator API.** No code to ship, no cost to us, and the browser keeps the models. It is absent from Firefox and Safari. Mozilla's published position is negative and WebKit has none.
- **Bergamot WebAssembly with Mozilla's models, served by us.** Works in every browser. It adds a runtime, a worker and the models to our storage and to the visitor's download, and the deferred budget has no room for the runtime. This is the option to return to if visitors without a translator turn out to matter.
- **A translation service.** Sends each headline to a third party and has a cost for each visitor. Ruled out by the plan.
- **A link to the browser's own page translation, or a copy button.** Both leave the list, and neither can be relied on to exist.

## Decision

Use the browser's Translator API, and say plainly when it is missing.

- A headline with no English line offers "Translate" where the line would be. If a language pack is needed, the row gives its size and asks first. The download shows its progress and can be stopped.
- After one translation has worked, one choice covers every headline. Only that choice is stored, in `localStorage`. Lines are kept in memory for the visit.
- Rows are translated shortly before they scroll into view, one at a time for each language. A row that leaves the page before its turn is dropped.
- A headline has 15 seconds. After that the row offers "Try again", the translator is closed, and the next headline gets a new one, because the browser answers in turn and one stuck title would hold up its whole language.
- With every headline chosen, a row whose pack is missing says so and offers that pack. In a browser without a translator the note above the list says it once, and the rows say nothing.
- The output is untrusted text. It becomes one line of at most 600 characters without control or direction characters, and React renders it as a text node with `lang="en"` and `dir="ltr"`. It carries the mark "Machine translation · device".
- A title whose language is unconfirmed (`und`, `und-Arab`) is not translated, because no language pair can be chosen honestly.
- The model runs for a reader who asked for it, on a title the page already shows. Nothing is stored or published, so the publisher reservations that gate ADR-0034 are not a gate here.

## Evidence

Tried in Chrome 159 on an M3 Pro on 21 December 2026, with synthetic headlines. All figures here are (research): one computer, one day.

- 38 of our 66 other feed languages can be translated into English. The rest, Persian, Urdu, Swahili and Albanian among them, are reported as unavailable, and the row says so.
- Chrome publishes no sizes. The packs measured were each about 57 MB to download and 79 MB on disk, and the first one also brings an engine of about 22 MB.
- The prior on several languages from one click was wrong. The first request uses up the click, and Chrome refuses the others with `NotAllowedError`. Each missing pack therefore has its own named button.
- A download can wait tens of seconds before its first progress event. The row shows a moving bar and Stop from the start, and Stop does not depend on the browser answering.

## Consequences

Readers in desktop Chrome and Edge can read most headlines in English. Chrome for Android has announced support from version 161. Readers in Firefox and Safari get a plain statement and no control. The wording of the pack size is ours and has to be checked when Chrome changes its models. To go back, remove `EnglishLine`'s device branch; the published lines do not depend on it.

Sources: [Chrome's Translator API guide](https://developer.chrome.com/docs/ai/translator-api) · [Android intent](https://groups.google.com/a/chromium.org/g/blink-dev/c/0h0ewrz-Kh0) · [Edge](https://blogs.windows.com/msedgedev/2026/06/02/expanding-on-device-ai-in-microsoft-edge-new-models-and-apis-for-the-web/) · [Mozilla's position](https://github.com/mozilla/standards-positions/issues/1015) · [WebKit's thread](https://github.com/WebKit/standards-positions/issues/339)
