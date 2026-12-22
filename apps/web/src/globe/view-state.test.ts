import { afterEach, expect, test, vi } from "vitest";
import { LANGS } from "@globalens/ui";
import { dropCamera, flushCamera, readView, replaceView, saveCamera, withCamera, withLanguage } from "./view-state";

test("a shared view restores latitude, longitude, zoom and a language beyond the number keys", () => {
  const url = new URL("https://example.org/?story=sample&ll=50.45,30.52&z=5.2&lang=uk#map");
  expect(readView(url)).toEqual({center:[30.52,50.45], radiusKm:null, zoom:5.2, language:LANGS.findIndex(lang => lang.tag === "uk")});
  withCamera(url, {longitude:-180,latitude:0, zoom:6.5});
  withLanguage(url, null);
  expect(url.searchParams.get("ll")).toBe("0,-180");
  expect(url.searchParams.get("story")).toBe("sample");
  expect(url.searchParams.has("lang")).toBe(false);
  expect(url.hash).toBe("#map");
});

test("invalid URL fields fall back independently", () => {
  for (const input of ["ll=,12", "ll=12,181", "ll=91,0", "ll=0,5,2", "ll=Infinity,0"]) {
    expect(readView(new URL("https://example.org/?" + input)).center).toBeNull();
  }
  expect(readView(new URL("https://example.org/?z=16.5&lang=does-not-exist"))).toEqual({center:null,radiusKm:null,zoom:null,language:null});
});

test("a radius is validated independently of the legacy zoom and requires a centre", () => {
  const url = new URL("https://example.org/?ll=20,30&z=5");
  for (const value of ["0.999", "3000.001", "Infinity", "1e2", " 222 ", "-200"]) {
    url.searchParams.set("r", value);
    expect(readView(url)).toMatchObject({radiusKm:null, zoom:5});
  }
  for (const value of [1, 222.012, 3000]) {
    url.searchParams.set("r", String(value));
    expect(readView(url).radiusKm).toBe(value);
  }
  url.searchParams.delete("ll");
  expect(readView(url).radiusKm).toBeNull();
});

test("writing a camera replaces the radius and clears it when only the zoom is known", () => {
  const url = new URL("https://example.org/?ll=20,30&z=5&r=222&edition=example&story=7.9");
  withCamera(url, {latitude:21, longitude:30, zoom:6, radiusKm:155.0006});
  expect(readView(url)).toMatchObject({center:[30,21], radiusKm:155.001, zoom:6});
  withCamera(url, {latitude:21, longitude:30, zoom:6});
  expect(url.searchParams.has("r")).toBe(false);
  expect(url.searchParams.get("edition")).toBe("example");
  expect(url.searchParams.get("story")).toBe("7.9");
});

// The module remembers its last write, so each test starts well after the one before it.
let started = 0;
function fakeAddress() {
  vi.useFakeTimers({toFake:["setTimeout", "clearTimeout", "performance"]});
  const address = {href:"https://example.org/"};
  const replaceState = vi.fn((_state: unknown, _title: string, url: URL) => { address.href = url.href; });
  vi.stubGlobal("location", address);
  vi.stubGlobal("history", {state:null, replaceState});
  vi.advanceTimersByTime(started += 100_000);
  return {address, replaceState};
}
afterEach(() => { dropCamera(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const camera = (longitude: number) => ({longitude, latitude:20, zoom:3, radiusKm:900});

test("ten seconds of a held key stay far below Safari's limit and end on the last position", () => {
  const {address, replaceState} = fakeAddress();
  for (let i = 0; i < 300; i++) { saveCamera(camera(i / 10)); vi.advanceTimersByTime(33); }
  vi.advanceTimersByTime(250);
  expect(replaceState.mock.calls.length).toBeLessThanOrEqual(42);
  expect(readView(new URL(address.href)).center).toEqual([29.9, 20]);
});

test("another address change takes a waiting camera with it, in one update", () => {
  const {address, replaceState} = fakeAddress();
  saveCamera(camera(1));
  saveCamera(camera(2));
  replaceView(url => withLanguage(url, 0));
  expect(replaceState).toHaveBeenCalledTimes(2);
  expect(readView(new URL(address.href)).center).toEqual([2, 20]);
  vi.advanceTimersByTime(1000);
  expect(replaceState).toHaveBeenCalledTimes(2);
});

test("a waiting camera can be written at once or forgotten", () => {
  const {address} = fakeAddress();
  saveCamera(camera(1));
  saveCamera(camera(2));
  flushCamera();
  expect(readView(new URL(address.href)).center).toEqual([2, 20]);
  saveCamera(camera(3));
  dropCamera();
  vi.advanceTimersByTime(1000);
  expect(readView(new URL(address.href)).center).toEqual([2, 20]);
});
