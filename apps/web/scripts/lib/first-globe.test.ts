import { expect, test } from "vitest";
import { earlyGlobeScript } from "./first-globe.ts";
import { checkPage, inlineScripts, policyFor, sha256Source, withMetaPolicy } from "./csp.ts";

const head = '<html><head><meta charset="utf-8"><link rel="stylesheet" href="/site.css"></head>';
const globe = head + '<body><img id="gl-first-paint"></body></html>';

test("a globe page hints the selected image after its policy and before blocking stylesheets", () => {
  const early = earlyGlobeScript(globe);
  expect(early).toBeTruthy();
  const html = withMetaPolicy(globe, policyFor([sha256Source(early)], []), early);
  expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script>"));
  expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('rel="stylesheet"'));
  expect(inlineScripts(html)).toEqual([early]);
  expect(checkPage(html, [])).toEqual([]);
});

test("other routes have no globe hint", () => {
  expect(earlyGlobeScript(head + '<body>Page not found</body></html>')).toBe("");
});

test.each([["?ll=12,-151", "/globe/w150.svg"], ["", "/globe/e030.svg"]])("the hint respects a saved centre or the visitor's time zone", (search, expected) => {
  const hints: Record<string,string>[] = [];
  const document = { documentElement:{dataset:{}}, createElement: () => ({}), head:{append:(el: Record<string,string>)=>hints.push(el)} };
  const clock = class { getTimezoneOffset() { return -120; } };
  new Function("document", "Date", "location", earlyGlobeScript(globe))(document, clock, {search});
  expect(hints).toEqual([{rel:"preload", as:"image", fetchPriority:"high", href:expected}]);
});
