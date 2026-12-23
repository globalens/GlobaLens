import { strings } from "@globalens/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { MapStory, NoHeadline } from "./map-story";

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

const card = (pinned = true) => renderToStaticMarkup(<MapStory base="https://data.example/" pinned={pinned} focusClose={false} lowDetail={false} close={() => {}}
  point={{...report, title:"Synthetic library opens", place:{longitude:-122.42, latitude:37.77}}} />);

test("a listed headline whose hour is not loaded has its card at once, from what the list knows", () => {
  expect(card()).toContain("Near San Francisco, United States");
  expect(card()).toMatch(/<a href="https:\/\/desk\.example\/reports\/18"[^>]*>(<bdi>)?Synthetic library opens/);
});

test("the card begins with the headline, and the note on its place comes last", () => {
  for (const pinned of [true, false]) {
    const html = card(pinned), note = pinned ? strings.globe.pinnedTagExplanation : strings.globe.tagExplanation;
    const order = ["Synthetic library opens", "<bdi>desk.example</bdi>", note].map(text => html.indexOf(text));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  }
});
