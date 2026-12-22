import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { parseNow } from "../data/now";
import { TopBar } from "./top-bar";

vi.mock("../globe/provider", () => ({
  useGlobeStage: () => ({ language: null, coverage: { selection: { at: null, span: 24 }, hours: [] } }),
}));

const stream = { listed_at: "2026-11-10T23:50:00Z", stamp: "2026-11-10T23:45:00Z" };
const doc = parseNow({ v: 1, seq: 1, manifest: `live/dt=2026-11-10/manifest/${"ab".repeat(16)}.json`, written_at: stream.listed_at, streams: { english: stream, translated: stream } });
const link = doc && { ...doc, frozen: "a".repeat(32) };
const text = (savedDay: string | null, shown = doc) => renderToStaticMarkup(
  <TopBar savedDay={savedDay} doc={shown} nowMs={Date.parse("2026-12-21T12:00:00Z")} cached={false} warnings={[]}
    retry={() => {}} onLatest={() => {}} coverageFailed={false} retryCoverage={() => {}} />,
).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("a saved day never speaks of the latest news or of how late it runs", () => {
  const saved = text("2026-11-10");
  expect(saved).toContain("Saved day, not live 10 Nov 2026");
  expect(saved).toContain("It does not update.");
  expect(saved).toContain("2026-11-10 23:45");
  expect(saved).not.toMatch(/latest|crawl lag/i);
});

test("the live site still says both", () => {
  expect(text(null)).toMatch(/Typical crawl lag.*latest news/);
});

test("a shared link is a saved view on the live site, and changes nothing on a saved day", () => {
  expect(text(null, link)).toContain("Saved view");
  expect(text("2026-11-10", link)).toBe(text("2026-11-10"));
});
