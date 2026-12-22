import { strings } from "@globalens/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { NoHeadline } from "./map-story";

const report = {iv:100, key:1, lang:1, t:1, title:"News | desk.example", outlet:"desk.example", hash:"1", url:"https://desk.example/reports/18"};

test("a report without a headline still leads to its article, by the outlet's name", () => {
  const html = renderToStaticMarkup(<NoHeadline report={report} pinned />);
  expect(html).toContain(strings.globe.noHeadline);
  expect(html).toMatch(/<a href="https:\/\/desk\.example\/reports\/18"[^>]*rel="noopener noreferrer"[^>]*><bdi>desk\.example<\/bdi><\/a>/);
  expect(html).not.toContain(report.title);
});

test("a preview under the pointer, an unsafe address and an unknown report give no link", () => {
  for (const [pinned, found] of [[false,report], [true,{...report,url:"javascript:alert(1)"}], [true,null]] as const) {
    const html = renderToStaticMarkup(<NoHeadline report={found} pinned={pinned} />);
    expect(html).toContain(strings.globe.noHeadline);
    expect(html).not.toContain("<a");
  }
});
