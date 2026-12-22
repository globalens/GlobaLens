import { costCopy, information, statsCopy } from "@globalens/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import Attributions from "./attributions/page";
import { CostPanel } from "./cost/CostPanel";
import { FeedPanel } from "./stats/FeedPanel";

test("a saved day says that it has no live numbers, and never waits for them", () => {
  for (const [page, copy] of [
    [<CostPanel key="cost" savedDay="2026-11-10" />, costCopy],
    [<FeedPanel key="stats" savedDay="2026-11-10" />, statsCopy],
  ] as const) {
    const html = renderToStaticMarkup(page);
    expect(html).toContain(copy.saved);
    for (const never of [copy.waiting, copy.failed, copy.retry, "<button"]) expect(html).not.toContain(never);
  }
});

test("the live site still loads its reports", () => {
  expect(renderToStaticMarkup(<CostPanel savedDay={null} />)).toContain(costCopy.waiting);
  expect(renderToStaticMarkup(<FeedPanel savedDay={null} />)).toContain(statsCopy.waiting);
});

test("an outlet that wants to be left out finds the form beside the sources", () => {
  const html = renderToStaticMarkup(<Attributions />);
  expect(html).toContain(`<a href="${information.optOutUrl}">${information.optOut}</a>`);
  expect(html).toMatch(/within 72 hours/);
});
