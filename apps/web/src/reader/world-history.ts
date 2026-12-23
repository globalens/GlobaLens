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
  const destination = named(without(without(history.state,"glWorldSearch"),LIST_PLACE));
  if (source) history.replaceState({...history.state,glWorldSearch:source},"");
  history.pushState(destination,"",next);
}
