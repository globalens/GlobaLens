import { afterEach, expect, test, vi } from "vitest";
import { type Map as LibreMap, type AddProtocolAction, type RequestTransformFunction, type ResourceType } from "maplibre-gl";
import { watchDetailTiles } from "./detail-tiles";

const hooks = vi.hoisted(() => ({
  addProtocol: vi.fn<(scheme: string, load: AddProtocolAction) => void>(),
  removeProtocol: vi.fn(),
}));
vi.mock("maplibre-gl", () => ({...hooks, AJAXError: class extends Error {}}));
afterEach(() => vi.unstubAllGlobals());

test("missing tile evidence belongs to one settled view of one map", async () => {
  const idle = vi.fn<(event: string, callback: () => void) => void>();
  const transform = vi.fn<(fn: RequestTransformFunction) => void>();
  const map = {on: idle, off: vi.fn(), setTransformRequest: transform};
  const fallback = vi.fn();
  const stop = watchDetailTiles(map as unknown as LibreMap, fallback);
  const registration = hooks.addProtocol.mock.calls[0];
  const settle = idle.mock.calls[0]?.[1];
  const route = transform.mock.calls[0]?.[0];
  if (!registration || !settle || !route) throw new Error("missing transport registration");
  const [scheme, load] = registration;
  const origin = "https://tiles.openfreemap.org/";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, {status: 404})));

  const hole = async (n: number) => {
    const url = `${origin}tile/8/20/${n}.pbf`;
    const request = await route(url, "Tile" as ResourceType);
    if (!request) throw new Error("tile request was not routed");
    await expect(load(request, new AbortController())).rejects.toThrow();
  };

  for (const n of [1, 2, 3]) {
    await hole(n);
    settle();
  }
  expect(fallback).not.toHaveBeenCalled();
  await Promise.all([hole(4), hole(4), hole(4)]);
  settle();
  expect(fallback).not.toHaveBeenCalled();
  await Promise.all([hole(4), hole(5), hole(6)]);
  settle();
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(await route(origin + "planet", "Source" as ResourceType)).toBeUndefined();
  stop();
  expect(map.off).toHaveBeenCalledWith("idle", settle);
  expect(hooks.removeProtocol).toHaveBeenCalledWith(scheme);
});
