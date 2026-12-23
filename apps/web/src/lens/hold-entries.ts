// New data arrives every few minutes. Someone partway down the list keeps the list they are
// reading, and is offered the new headlines. Any move of their own shows the new data at once.
import type {LensCap} from "@globalens/lens/cap";
import {useCallback, useEffect, useRef, useState, type RefObject} from "react";

interface Points { iv: ArrayLike<number>; key: ArrayLike<number>; lang: ArrayLike<number> }
interface Entry { data: {points: Points} }

// The window is a day long, so the low bits of its quarter-hour number identify it, and a report's
// two numbers fit one exact integer.
const reportId = (iv: number, key: number) => (iv % 65_536) * 2 ** 32 + key;

function reportsInside<T extends Entry>(entries: readonly T[], {center:[x,y,z], chordSquared}: LensCap,
  language: number | null, vectorsFor: (entry: T) => Float32Array): Set<number> {
  const found = new Set<number>();
  for (const entry of entries) {
    const {iv, key, lang} = entry.data.points, vectors = vectorsFor(entry);
    for (let i = 0; i < iv.length; i++) {
      if (language !== null && lang[i] !== language) continue;
      const dx = (vectors[3*i] ?? 0) - x, dy = (vectors[3*i+1] ?? 0) - y, dz = (vectors[3*i+2] ?? 0) - z;
      if (dx*dx + dy*dy + dz*dz <= chordSquared) found.add(reportId(iv[i] ?? 0, key[i] ?? 0));
    }
  }
  return found;
}

/** Mapped reports inside the ring that are in `latest` and not in `shown`. The two feeds arrive at
 * different times, so a report can be new here and older than the newest one shown. */
export function countNewer<T extends Entry>(shown: readonly T[], latest: readonly T[], cap: LensCap,
  language: number | null, vectorsFor: (entry: T) => Float32Array): number {
  const known = new Set(shown), before = reportsInside(shown, cap, language, vectorsFor);
  let count = 0;
  for (const id of reportsInside(latest.filter(entry => !known.has(entry)), cap, language, vectorsFor)) if (!before.has(id)) count++;
  return count;
}

const PAST_TOP = 24;

/** Whether someone is partway down this section, or has the keyboard or an open list of copies in it. */
export function useReading(section: RefObject<HTMLElement | null>): boolean {
  const [reading, setReading] = useState(false);
  const past = useRef(false);
  useEffect(() => {
    const update = () => {
      const list = section.current?.querySelector("ul");
      setReading(past.current || !!list && (list.contains(document.activeElement) || !!list.querySelector("[aria-expanded=true]")));
    };
    const scrolled = ({target}: Event) => {
      const own = section.current;
      if (!own || !(target instanceof Element) || !target.contains(own)) return;
      past.current = target.scrollTop > 0 && own.getBoundingClientRect().top < target.getBoundingClientRect().top - PAST_TOP;
      update();
    };
    // Focus has left the old element, but not yet reached the new one, while focusout runs.
    const later = () => queueMicrotask(update);
    document.addEventListener("scroll",scrolled,{capture:true,passive:true});
    document.addEventListener("focusin",update);
    document.addEventListener("focusout",later);
    // A list of outlets opens and closes with a press, once React has drawn it.
    const pressed = () => requestAnimationFrame(update);
    document.addEventListener("click",pressed);
    return () => {
      document.removeEventListener("scroll",scrolled,true);
      document.removeEventListener("focusin",update);
      document.removeEventListener("focusout",later);
      document.removeEventListener("click",pressed);
    };
  }, [section]);
  return reading;
}

/** The value to show: the latest, unless only the data changed while someone is reading.
 * `view` names everything the reader chose; a change in it shows the latest. */
export function useHeld<T>(latest: T, view: readonly unknown[], reading: boolean): {shown: T; waiting: boolean; show: () => void} {
  const [held, setHeld] = useState({value:latest, view});
  const sameView = held.view.length === view.length && held.view.every((part,i) => Object.is(part,view[i]));
  const waiting = held.value !== latest && sameView && reading;
  const show = useCallback(() => setHeld({value:latest, view}), [latest, view]);
  if (!waiting && (held.value !== latest || !sameView)) setHeld({value:latest, view});
  return {shown:waiting ? held.value : latest, waiting, show};
}
