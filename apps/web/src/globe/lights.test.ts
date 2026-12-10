import {expect, test, vi} from "vitest";
import type {Map as LibreMap} from "maplibre-gl";
import type {CoverageEntry} from "./coverage";
import {createLensCap} from "@globalens/lens/cap";
import {createLights} from "./lights";

const {setProps} = vi.hoisted(() => ({setProps:vi.fn()}));
vi.mock("@deck.gl/maplibre", () => ({MapLibreOverlay: class { setProps = setProps; }}));

test("registers the dot layers below labels after pending style updates settle", () => {
  const map = {addControl:vi.fn(), removeControl:vi.fn(), once:vi.fn(), off:vi.fn(),
    isStyleLoaded:vi.fn().mockReturnValue(false)};
  const lights = createLights(map as unknown as LibreMap);
  const entry = {ref:{key:"empty",rows:0},data:{}} as CoverageEntry;
  lights.draw([entry],createLensCap(0,0,0.1),null);
  expect(map.once).toHaveBeenCalledWith("idle",expect.any(Function));
  map.isStyleLoaded.mockReturnValue(true);
  const [registration] = map.once.mock.calls;
  if (!registration) throw new Error("Missing idle callback");
  registration[1]();
  expect(setProps).toHaveBeenLastCalledWith({layers:[]});
  lights.destroy();
});
