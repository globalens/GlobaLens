import { strings } from "@globalens/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { parseNow } from "../data/now";
import { TopBar } from "./top-bar";

// A visitor nine hours ahead of UTC, set before any time is formatted.
vi.stubEnv("TZ", "Asia/Tokyo");
const stage = vi.hoisted(() => ({ atLimit: false }));
vi.mock("../globe/provider", () => ({
  useGlobeStage: () => ({ language: null, coverage: { selection: { at: null, span: 24 }, hours: [], atLimit: stage.atLimit } }),
}));

const stream = { listed_at: "2026-11-10T23:50:00Z", stamp: "2026-11-10T23:45:00Z" };
const doc = parseNow({ v: 1, seq: 1, manifest: `live/dt=2026-11-10/manifest/${"ab".repeat(16)}.json`, written_at: stream.listed_at, streams: { english: stream, translated: stream } });
const link = doc && { ...doc, frozen: "a".repeat(32) };
const text = (savedDay: string | null, { shown = doc, coverageFailed = false } = {}) => renderToStaticMarkup(
  <TopBar savedDay={savedDay} doc={shown} nowMs={Date.parse("2026-12-21T12:00:00Z")} cached={false} warnings={[]}
    retry={() => {}} onLatest={() => {}} coverageFailed={coverageFailed} retryCoverage={() => {}} />,
).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("a saved day never speaks of the latest news or of how late it runs", () => {
  const saved = text("2026-11-10");
  expect(saved).toContain("Saved day, not live 10 Nov 2026 UTC");
  expect(saved).toContain("It does not update.");
  expect(saved).toMatch(/News up to 10 Nov 23:\d\d , UTC/);
  expect(saved).not.toMatch(/latest|shows up here/i);
});

test("a live day keeps the visitor's own clock", () => {
  expect(text(null)).toMatch(/News up to 11 Nov 08:\d\d , your time/);
});

test("the live site still says both", () => {
  expect(text(null)).toMatch(/Most news shows up here .* after it is published.*latest it has/);
});

test("a shared link is a saved view on the live site, and changes nothing on a saved day", () => {
  expect(text(null, { shown: link })).toContain("Saved view");
  expect(text("2026-11-10", { shown: link })).toBe(text("2026-11-10"));
});

test("a preview that is out of reads for the day says when it is back, and offers no retry", () => {
  stage.atLimit = true;
  expect(text("2026-11-10", { coverageFailed: true })).toContain(strings.globe.dayLimit);
  expect(text("2026-11-10", { coverageFailed: true })).not.toContain(strings.globe.retryCoverage);
  stage.atLimit = false;
  expect(text("2026-11-10", { coverageFailed: true })).toContain(strings.globe.retryCoverage);
});
