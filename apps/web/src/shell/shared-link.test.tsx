// A shared link to the free preview (ADR-0037): the preview has a daily limit and no latest edition.
import { strings } from "@globalens/ui";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

import { DayLimit } from "../data/day-limit";
import { parseNow } from "../data/now";
import { ObjectGone } from "../data/point-window-http";
import { failedLoad } from "../data/use-now";
import type { DataState } from "./state";

const site = vi.hoisted(() => ({ savedDay: null as string | null, stage: {} }));
vi.mock("../globe/provider", () => ({ useGlobeStage: () => site.stage }));
vi.mock("../data/hosts", () => ({ get SAVED_DAY() { return site.savedDay; }, SITE_HOSTS: {} }));
vi.mock("../lens/results", () => ({ LensResults: () => null }));
vi.mock("next/link", () => ({ default: ({ children }: { children?: ReactNode }) => <a>{children}</a> }));
import { Shell } from "./shell";

const stream = { listed_at: "2026-11-10T23:50:00Z", stamp: "2026-11-10T23:45:00Z" };
const doc = parseNow({ v: 1, seq: 1, manifest: `live/dt=2026-11-10/manifest/${"ab".repeat(16)}.json`, written_at: stream.listed_at, streams: { english: stream, translated: stream } });
if (!doc) throw new Error("the fixture is not a now.json");
const front: DataState = { phase: "ready", now: doc };
const link: DataState = { phase: "ready", now: { ...doc, frozen: "a".repeat(32) } };

/** What the page says, given what its two loads came to. */
function page(data: DataState, coverage: { failed: boolean; atLimit?: boolean; gone?: boolean }) {
  site.stage = {
    webgl: "ready", detent: "half", reading: false, setDetent() {}, feed: { data, retry() {} }, view: { lat: 0, lon: 0 },
    settled: null, moving: false, areaCodes: [], place: null, language: null, shared: null, sharedRadiusKm: null, peeking: false,
    goHome() {}, selectLanguage() {},
    coverage: { selection: { at: null, span: 24 }, hours: [], hourlyCounts: [], windowData: null, mapData: null, shownNow: null, atLimit: false, gone: false, retry() {}, ...coverage },
  };
  return renderToStaticMarkup(<Shell />).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}
const { retry, seeLatest, savedFailed, savedGone } = strings.states;
const { dayLimit, retryCoverage } = strings.globe;

beforeEach(() => { site.savedDay = "2026-11-10"; });

test.each([["the front page", front], ["a shared link", link]])("%s of a preview that is out of reads says when the news is back, and offers nothing that cannot work", (_, data) => {
  const text = page(data, { failed: true, atLimit: true });
  expect(text.split(dayLimit)).toHaveLength(2);
  for (const other of [savedFailed, retry, retryCoverage, seeLatest]) expect(text).not.toContain(other);
});

test("a link to one pass says the same when the limit stops its first file", () => {
  const text = page(failedLoad(new DayLimit(), null, true), { failed: false });
  expect(text.split(dayLimit)).toHaveLength(2);
  for (const other of [savedFailed, retry, seeLatest]) expect(text).not.toContain(other);
});

test("a preview's link that does not load offers a retry, and never a latest edition", () => {
  for (const text of [page(link, { failed: true }), page(failedLoad(new Error("offline"), null, true), { failed: false })]) {
    expect(text).toContain(savedFailed);
    expect(text).toContain(retry);
    expect(text).not.toContain(seeLatest);
  }
});

test("a link to a pack that is gone never says so on a preview, which opens its view in the day it has", () => {
  for (const text of [page(link, { failed: true, gone: true }), page(failedLoad(new ObjectGone(), null, true), { failed: false })]) {
    for (const other of [savedGone, savedFailed, retry, retryCoverage, seeLatest]) expect(text).not.toContain(other);
  }
});

test("the live site's link still offers the latest edition", () => {
  site.savedDay = null;
  for (const text of [page(link, { failed: true, gone: true }), page(failedLoad(new ObjectGone(), null, true), { failed: false })]) {
    expect(text).toContain(savedGone);
    expect(text).toContain(seeLatest);
  }
});

test("a failed load that nobody shared is neither gone nor saved", () => {
  expect(failedLoad(new Error("offline"), doc, false)).toEqual({ phase: "failed", lastGood: doc });
});
