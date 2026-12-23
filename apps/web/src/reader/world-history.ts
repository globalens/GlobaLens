import {PICKED_PLACE, withRegion, type PickedPlace} from "../globe/picked-place";

// Only the return address for a worldwide result belongs to its history entry.
// The URL remains a shareable lens, and publisher text stays out of browser history.
export interface WorldSearchReturn {
  query:string;
  edition:string;
  story:string;
  top:number;
  open?:string[];
  /** The result stood in the headline list, not in the search box. */
  inList?:boolean;
}

const storyId = /^\d{1,10}\.\d{1,10}$/;

export function worldSearchReturn(state:unknown):WorldSearchReturn | null {
  if (!state || typeof state !== "object" || !("glWorldSearch" in state)) return null;
  const saved = state.glWorldSearch as Partial<WorldSearchReturn> | null;
  return saved && typeof saved.query === "string" && saved.query.length <= 96 &&
    typeof saved.edition === "string" && /^[a-f0-9]{32}$/.test(saved.edition) &&
    typeof saved.story === "string" && storyId.test(saved.story) &&
    (saved.open === undefined || (Array.isArray(saved.open) && saved.open.length <= 12 &&
      saved.open.every(id => typeof id === "string" && storyId.test(id)))) &&
    typeof saved.top === "number" && Number.isFinite(saved.top) ? saved as WorldSearchReturn : null;
}

/** Where someone is in the list, kept by lens/list-place.ts. */
export const LIST_PLACE = "glListPlace";

export function without(state:unknown, field:string) {
  if (!state || typeof state !== "object" || !(field in state)) return state;
  const next = {...state};
  Reflect.deleteProperty(next,field);
  return next;
}

/** The centre and the radius of the Lens in an address. */
export function areaOf(search: string): string {
  const address = new URLSearchParams(search);
  return (address.get("ll") ?? "") + "/" + (address.get("r") ?? "");
}
/** An address without a radius gets one when the layout changes, so a missing one says nothing. The
 * map itself is exact to a few metres. */
export function sameArea(a: string, b: string): boolean {
  const [center, radius] = a.split("/"), [otherCenter, otherRadius] = b.split("/");
  return center === otherCenter && (!radius || !otherRadius || Math.abs(Number(radius) - Number(otherRadius)) <= 0.01);
}

/** On a phone an open pin is an entry of its own, so that the phone's Back closes it. */
export interface PinStep {
  story:string;
  /** Where the Lens was in the entry before. */
  area:string;
  /** A light was pressed, which may have moved the globe. Otherwise it is a headline of the newspaper. */
  light:boolean;
}
const PIN = "glPin", PINNED_FROM = "glPinnedFrom";

export function pinStep(state:unknown):PinStep | null {
  if (!state || typeof state !== "object" || !(PIN in state)) return null;
  const pin = state[PIN] as Partial<PinStep> | null;
  return pin && typeof pin.story === "string" && storyId.test(pin.story) &&
    typeof pin.area === "string" && typeof pin.light === "boolean" ? pin as PinStep : null;
}

/** The newspaper's headline whose pin is the entry after this one. */
export function pinnedFrom(state:unknown):string | null {
  return state && typeof state === "object" && PINNED_FROM in state && typeof state[PINNED_FROM] === "string" ? state[PINNED_FROM] : null;
}

/** Goes on to a pin. One light after another is still one step away from where the reader was. */
export function enterPin(next:URL, pin:PinStep) {
  const state = without(without(history.state,PIN),PINNED_FROM);
  const open = pin.light ? pinStep(history.state) : null;
  const pinned = {...without(without(state,"glWorldSearch"),LIST_PLACE) as object | null,[PIN]:{...pin,area:open?.area ?? pin.area}};
  if (open) { history.replaceState(pinned,"",next); return; }
  history.replaceState(pin.light ? state : {...state as object | null,[PINNED_FROM]:pin.story},"");
  history.pushState(pinned,"",next);
}

/** The pin was put away without going back. A reload must not bring it again. */
export function leavePin() {
  const url = new URL(location.href);
  url.searchParams.delete("story");
  history.replaceState(without(history.state,PIN),"",url);
}

export function dismissWorldSearch() {
  const current = history.state;
  const next = without(current,"glWorldSearch");
  if (next !== current) history.replaceState(next,"");
}

/** The reader has chosen another place in this entry, so the headline they were reading is not where to return. */
export function dismissListPlace() {
  const current = history.state;
  const next = without(current,LIST_PLACE);
  if (next !== current) history.replaceState(next,"");
}

/** The globe has left the place that was chosen in the search. */
export function dismissPickedPlace() {
  const current = history.state;
  const next = without(current,PICKED_PLACE);
  const url = new URL(location.href);
  withRegion(url,undefined);
  if (next !== current || url.href !== location.href) history.replaceState(next,"",url);
}

/** The state that a shared link names. From here on it is a place like one chosen in the search. */
export function keepPickedPlace(place:PickedPlace) {
  history.replaceState({...history.state as object | null,[PICKED_PLACE]:place},"");
}

/** Without `picked` the view stays where it is, and so does the name of a chosen place. */
export function pushPlace(next:URL, source?:WorldSearchReturn, picked?:PickedPlace | null) {
  const named = (state:unknown) => picked === undefined ? state : picked
    ? {...state as object | null,[PICKED_PLACE]:picked} : without(state,PICKED_PLACE);
  if (next.href === location.href && !source) {
    if (picked !== undefined) history.replaceState(named(history.state),"");
    return;
  }
  // The new entry starts at the top of its own list.
  const destination = named(without(without(without(without(history.state,"glWorldSearch"),LIST_PLACE),PIN),PINNED_FROM));
  if (source) history.replaceState({...history.state,glWorldSearch:source},"");
  history.pushState(destination,"",next);
}
