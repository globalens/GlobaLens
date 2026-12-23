import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {areaOf, enterPin, leavePin, LIST_PLACE, pinnedFrom, pinStep, pushPlace} from "./world-history";

const site = "https://site.example/";
let entries: {state: unknown; url: string}[];
const at = (i: number) => entries.at(i)?.state;

beforeEach(() => {
  entries = [{state:{[LIST_PLACE]:"the row"}, url:site + "?ll=20,30&r=900"}];
  const set = (state: unknown, _: string, url?: URL) => ({state, url:url?.href ?? entries.at(-1)?.url ?? site});
  vi.stubGlobal("history", {
    get state() { return at(-1); },
    replaceState(...a: Parameters<typeof set>) { entries.splice(-1, 1, set(...a)); },
    pushState(...a: Parameters<typeof set>) { entries.push(set(...a)); },
  });
  vi.stubGlobal("location", {get href() { return entries.at(-1)?.url; }});
});
afterEach(() => { vi.unstubAllGlobals(); });

function pin(story: string, place: string, light: boolean) {
  const next = new URL(site + "?" + place + "&story=" + story);
  enterPin(next, {story, area:areaOf(next.search), light});
}

test("a headline's pin is one step after the newspaper, which knows the row", () => {
  pin("1.2", "ll=20,30&r=900", false);
  expect(entries).toHaveLength(2);
  expect(pinnedFrom(at(0))).toBe("1.2");
  expect(at(0)).toHaveProperty(LIST_PLACE);
  expect(at(1)).toEqual({glPin:{story:"1.2", area:"20,30/900", light:false}});
});

test("one light after another is one step, and remembers where the reader started", () => {
  pin("1.2", "ll=20,30&r=900", true);
  pin("1.3", "ll=21,31&r=900", true);
  expect(entries).toHaveLength(2);
  expect(pinnedFrom(at(0))).toBeNull();
  expect(pinStep(at(1))).toEqual({story:"1.3", area:"20,30/900", light:true});
});

test("a second headline from the raised newspaper is a second step", () => {
  pin("1.2", "ll=20,30&r=900", false);
  pin("1.3", "ll=20,30&r=900", false);
  expect(entries).toHaveLength(3);
  expect(pinStep(at(1))).toBeNull();
  expect(pinnedFrom(at(1))).toBe("1.3");
});

test("a pin that is put away stays away, and a new place takes no pin along", () => {
  pin("1.2", "ll=20,30&r=900", false);
  pushPlace(new URL(site + "?ll=1,2&r=300"));
  expect(at(2)).toEqual({});
  entries.pop();
  leavePin();
  expect(entries.at(-1)).toEqual({state:{}, url:site + "?ll=20%2C30&r=900"});
});

test("a state that is not ours says nothing", () => {
  for (const state of [null, 1, {glPin:null}, {glPin:{story:"x", area:"", light:true}}, {glPin:{story:"1.2"}}]) expect(pinStep(state)).toBeNull();
});
