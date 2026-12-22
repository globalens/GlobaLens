import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";

import type { useDayPlayback } from "./timeline";

afterEach(() => { vi.doUnmock("../data/hosts"); vi.resetModules(); });

test.each([[null, "Latest edition"], ["2026-11-10", "Full day"]])("with the saved day %s, the way back is called %s", async (day, label) => {
  vi.doMock("../data/hosts", () => ({ SAVED_DAY: day }));
  const { Timeline } = await import("./timeline");
  const at = Date.parse("2026-11-10T23:00:00Z");
  const playback = {
    playing: false, index: 0, at, selection: { at: null, span: 24 }, hours: [at], hourlyCounts: [3], shownNow: null,
  } as unknown as ReturnType<typeof useDayPlayback>;
  const html = renderToStaticMarkup(<Timeline playback={playback} onPlay={() => {}} />);
  expect(/<button[^>]*>([^<]*)</.exec(html)?.[1]).toBe(label);
  expect(html.includes("Latest edition")).toBe(day === null);
});
