import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { AboutMap } from "./about-map";

const stage = vi.hoisted(() => ({ atLimit: false }));
vi.mock("./provider", () => ({
  useGlobeStage: () => ({ webgl: "ready", mapMode: "openfreemap-only", coverage: { atLimit: stage.atLimit } }),
}));

const folded = () => renderToStaticMarkup(
  <AboutMap zoom={3} position={null} touched topicNote={null} unlocated={0} wider={0} range="" older={false} timing={false}
    onToggleTiming={() => {}} />,
).includes("data-folded");

// The credit folds into the button after a few seconds. At the day's read limit the list and the credits
// under it are gone, while the map still shows OpenStreetMap's data.
test("the map keeps its credit on screen once the day's reads are used up", () => {
  expect(folded()).toBe(true);
  stage.atLimit = true;
  expect(folded()).toBe(false);
});
