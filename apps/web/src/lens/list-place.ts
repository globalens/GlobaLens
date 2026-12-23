// Where someone is in the list belongs to its history entry, so Back and a reload return to it.
// Only the report's two numbers are kept: publisher text stays out of browser history.
import {useEffect, useLayoutEffect, useRef, type RefObject} from "react";
import {useGlobeStage, type Detent} from "../globe/provider";
import {pressedGround} from "../globe/first-paint";
import {dismissListPlace, LIST_PLACE, without} from "../reader/world-history";

interface Row { iv: number; key: number }
export interface ListPlace {
  /** The first headline in view, and how far its top is below the top of the list's window. */
  story: string; top: number;
  /** How many headlines had been loaded, because the reader may have asked for older ones. */
  rows: number;
  /** The language, topic and hours the place belongs to. */
  view: string;
  /** The part of the world it belongs to, as the address gave it. */
  area: string;
  drawer: Detent;
}
const DRAWERS = ["peek","half","full"];

/** The centre and the radius of the Lens in an address. */
export function areaOf(search: string): string {
  const address = new URLSearchParams(search);
  return (address.get("ll") ?? "") + "/" + (address.get("r") ?? "");
}
/** An address without a radius gets one when the layout changes, so a missing one says nothing. The
 * map itself is exact to a few metres. */
function sameArea(a: string, b: string): boolean {
  const [center, radius] = a.split("/"), [otherCenter, otherRadius] = b.split("/");
  return center === otherCenter && (!radius || !otherRadius || Math.abs(Number(radius) - Number(otherRadius)) <= 0.01);
}

export function savedPlace(state: unknown, view: string, area: string): ListPlace | null {
  if (!state || typeof state !== "object" || !(LIST_PLACE in state)) return null;
  const place = state[LIST_PLACE] as Partial<ListPlace> | null;
  return place && typeof place.story === "string" && /^\d{1,10}\.\d{1,10}$/.test(place.story) &&
    typeof place.top === "number" && Number.isFinite(place.top) && typeof place.rows === "number" && place.view === view &&
    typeof place.area === "string" && sameArea(place.area, area) &&
    typeof place.drawer === "string" && DRAWERS.includes(place.drawer) ? place as ListPlace : null;
}

/** The first row that reaches below `line`. When every row is above it, the last one. */
export function firstInView(rows: readonly {top: number; bottom: number}[], line: number): number {
  const found = rows.findIndex(({bottom}) => bottom > line + 1);
  return found < 0 ? rows.length - 1 : found;
}

function scrollerOf(list: Element): Element | null {
  for (let box = list.parentElement; box; box = box.parentElement) {
    if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  }
  return null;
}

const SAVE_MS = 150; // Chrome allows about seven history writes a second.
const RETURN_MS = 10_000;

/** Keeps the reader's place in `list`, whose items are `rows` in order. A list that has no saved place
 * starts at its top. `more` loads the next page, or is null when there is none to ask for now.
 * A list without a `view`, inside an opened area, keeps no place. */
export function useListPlace(section: RefObject<HTMLElement | null>, list: RefObject<HTMLUListElement | null>, rows: readonly Row[], view: string | null,
  more: (() => void) | null) {
  const {detent, setDetent} = useGlobeStage();
  const returning = useRef<ListPlace | null>(null);
  const latest = useRef({rows, view, detent, more});
  latest.current = {rows, view, detent, more};
  const save = useRef<{now(): void; soon(): void} | null>(null);

  useLayoutEffect(() => {
    if (view === null) return;
    // A click on the still globe, made before this list was there, is newer than the saved place.
    if (pressedGround(document)) dismissListPlace();
    const place = savedPlace(history.state, view, areaOf(location.search));
    // From here on, the reader decides where the list is, and the browser keeps it there.
    const end = () => {
      returning.current = null;
      list.current?.style.removeProperty("overflow-anchor");
    };
    const limit = place ? window.setTimeout(end, RETURN_MS) : undefined;
    if (place) {
      returning.current = place;
      if (place.drawer !== latest.current.detent) setDetent(place.drawer);
    } else {
      const own = section.current, box = own && scrollerOf(own);
      const past = own && box ? own.getBoundingClientRect().top - box.getBoundingClientRect().top : 0;
      if (past < 0) box?.scrollBy({top:past, behavior:"instant"});
    }
    let timer: number | undefined;
    const write = () => {
      window.clearTimeout(timer);
      timer = undefined;
      const items = list.current?.children, box = list.current && scrollerOf(list.current);
      if (returning.current || !items?.length || !box) return;
      const line = box.getBoundingClientRect().top;
      const bounds = [...items].map(item => item.getBoundingClientRect());
      const at = firstInView(bounds, line), row = latest.current.rows[at], top = bounds[at]?.top;
      const start = box.scrollTop <= 0;
      if (start || !row || top === undefined) {
        const cleared = without(history.state, LIST_PLACE);
        if (cleared !== history.state) history.replaceState(cleared, "");
        return;
      }
      const next: ListPlace = {story:row.iv + "." + row.key, top:Math.round(top - line), rows:items.length,
        view, area:areaOf(location.search), drawer:latest.current.detent};
      history.replaceState({...history.state as object | null, [LIST_PLACE]:next}, "");
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(write, SAVE_MS);
    };
    save.current = {now:write, soon};
    const scrolled = ({target}: Event) => {
      if (!(target instanceof Element) || !list.current || !target.contains(list.current)) return;
      soon();
    };
    // A link may leave this page before the timer runs.
    const leaving = () => { if (timer !== undefined) write(); };
    const forget = () => { window.clearTimeout(timer); timer = undefined; };
    const own = ["wheel","touchmove","pointerdown","keydown"] as const;
    for (const type of own) window.addEventListener(type, end, {capture:true, passive:true});
    document.addEventListener("scroll", scrolled, {capture:true, passive:true});
    document.addEventListener("click", leaving, true);
    window.addEventListener("popstate", forget, true);
    return () => {
      forget();
      window.clearTimeout(limit);
      end();
      save.current = null;
      for (const type of own) window.removeEventListener(type, end, {capture:true});
      document.removeEventListener("scroll", scrolled, {capture:true});
      document.removeEventListener("click", leaving, true);
      window.removeEventListener("popstate", forget, true);
    };
  }, [section, list, view, setDetent]);

  // The drawer is part of the place.
  useEffect(() => { if (view !== null && savedPlace(history.state, view, areaOf(location.search))) save.current?.now(); }, [detent, view]);

  // Other headlines under the same scroll position, as after a click on the globe, are another place.
  useEffect(() => { save.current?.soon(); }, [rows]);

  // The list can arrive in parts, and its rows can change height as fonts and the map load.
  // The place is found again after each change, until the reader moves the list.
  // Chrome also corrects the scroll, by where the text is: a late font moved a returned list by 3 px.
  // Its correction waits until this one is done.
  useLayoutEffect(() => {
    const ul = list.current;
    if (!returning.current || !ul || !rows.length) return;
    ul.style.setProperty("overflow-anchor", "none");
    const at = rows.findIndex(row => row.iv + "." + row.key === returning.current?.story);
    const find = () => {
      const back = returning.current;
      if (!back) return;
      const item = ul.children[at], box = scrollerOf(ul);
      const off = item && box ? item.getBoundingClientRect().top - box.getBoundingClientRect().top - back.top : 0;
      if (Math.abs(off) >= 1) box?.scrollBy({top:off, behavior:"instant"});
    };
    find();
    if (at < 0 && rows.length < (returning.current?.rows ?? 0)) latest.current.more?.();
    const observer = new ResizeObserver(find);
    observer.observe(ul);
    if (ul.parentElement) observer.observe(ul.parentElement);
    return () => observer.disconnect();
  }, [rows, list, detent]);
}
